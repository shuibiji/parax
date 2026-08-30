#!/usr/bin/env bun
/**
 * @fileoverview 校验并原子更新计划产物中的固定区段
 */

import {execFileSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {
    existsSync,
    lstatSync,
    readFileSync,
    readdirSync,
    rmSync,
} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, join, resolve} from "node:path";
import {checkCaseShape} from "../lib/bdd-case-shape.ts";
import {checkCaseVisualTargets} from "../lib/case-visual-target.ts";
import {
    type DurableAtomicWriteLifecycle,
    withFileLock,
    writeFileAtomic,
    writeFileAtomicDurable,
} from "../lib/file-transaction.ts";
import {
    parseDesignSystem,
    readDesignSystemInputFile,
    renderDesignSystemInput,
} from "../lib/design-system-artifact.ts";
import {
    parsePlanRestoreArtifact,
    parsePlanRestoreFilename,
} from "../lib/plan-restore-artifact.ts";
import {collaborationPaths} from "../lib/project-settings.ts";
import {
    type DecisionAuditDraft,
    type FailureMode,
    type ImplementationTaskDraft,
    PLAN_BASE_SECTION_FIELDS,
    PLAN_FILE_PATTERN,
    type PlanBaseDraft,
    appendDecisionAuditRow,
    checkPlanArtifactShape,
    extractApprovedDesignDirection,
    extractCaseReport,
    extractDecisionAuditTrail,
    extractDesignEvidence,
    extractFailureModes,
    extractImplementationTasks,
    extractPlanBase,
    extractProposedDesign,
    mergeImplementationTasks,
    replaceApprovedDesignDirection,
    replaceApprovedMockups,
    replaceCaseReport,
    replaceFailureModes,
    replaceImplementationTasks,
    replacePlanBase,
    replacePlanRestorePoint,
    replaceProposedDesign,
    replaceReviewReport,
    upsertApprovedMockups,
} from "../lib/plan-artifact.ts";
import {sanitizeBranch, slugify} from "./parax-slug.ts";

// 同一秒内分配计划文件名的最大尝试次数
const NEW_PLAN_ALLOCATION_ATTEMPTS = 60;
// 计划和临时语义输入的最大字节数
const MAX_PLAN_TEXT_BYTES = 16 * 1024 * 1024;
// Autoplan 汇总任务时采用的固定阶段顺序
const AUTOPLAN_TASK_PHASES = [
    "plan-review",
    "design-review",
    "plan-eng-review",
] as const;
// 原子替换中断后可能遗留的临时文件后缀
const PLAN_ATOMIC_TEMP_SUFFIX = /^\d+\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/i;
// 计划修订暂存目录中受管的原子替换临时文件
const PLAN_STAGED_ATOMIC_TEMP = /^plan-revision-[1-9]\d*-[0-9a-f-]{36}\.md\.([1-9]\d*)\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/i;
// 新计划发布中受管的持久化原子替换临时文件
const PLAN_FAMILY_ATOMIC_TEMP = /^(.*-plan-\d{8}-\d{6}\.md)\.([1-9]\d*)\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/i;

/**
 * 新计划发布测试使用的进程中断阶段
 */
type PlanPublishFailpoint =
    | "before-write"
    | "during-temp-write"
    | "before-rename"
    | "after-rename"
    | "before-readback";

/**
 * 计划修订的正式路径和临时正文路径
 */
interface PlanRevisionPaths {
    planPath: string;
    bodyPath: string;
}

/**
 * 单次严格读取返回的完整计划快照
 */
interface PlanSnapshot {
    planPath: string;
    body: string;
    planBase: ReturnType<typeof extractPlanBase>;
    failureModes: ReturnType<typeof extractFailureModes>;
    implementationTasks: ReturnType<typeof extractImplementationTasks>;
    decisionAuditTrail: ReturnType<typeof extractDecisionAuditTrail>;
    caseReport: ReturnType<typeof extractCaseReport>;
    designEvidence: ReturnType<typeof extractDesignEvidence>;
    proposedDesign: ReturnType<typeof extractProposedDesign>;
    approvedDesignDirection: ReturnType<typeof extractApprovedDesignDirection>;
}

/**
 * 读取 Git 命令输出
 * @param args Git 参数
 * @param cwd Git 工作目录
 * @returns 成功时的输出或失败时的空值
 */
function gitOutput(args: string[], cwd: string): string | null {
    try {
        return execFileSync("git", args, {
            cwd,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        }).trim();
    } catch {
        return null;
    }
}

/**
 * 读取当前仓库根目录
 * @returns 规范仓库根目录
 */
function repositoryRoot(): string {
    const root = gitOutput(["rev-parse", "--show-toplevel"], process.cwd());
    if (!root) {
        throw new Error("PLAN: NOT_GIT_REPOSITORY");
    }
    return resolve(root);
}

/**
 * 生成计划文件名使用的本地时间戳
 * @param value 时间值
 * @returns 十四位计划时间戳
 */
function planTimestamp(value: Date): string {
    const year = String(value.getFullYear()).padStart(4, "0");
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    const hours = String(value.getHours()).padStart(2, "0");
    const minutes = String(value.getMinutes()).padStart(2, "0");
    const seconds = String(value.getSeconds()).padStart(2, "0");
    return `${year}${month}${day}-${hours}${minutes}${seconds}`;
}

/**
 * 解析当前项目的规范计划目录
 * @param root 仓库根目录
 * @returns 项目计划目录
 */
function projectPlanDir(root: string): string {
    const remote = gitOutput(["remote", "get-url", "origin"], root);
    const slug = slugify(remote || root);
    return resolve(collaborationPaths(root, slug).planDir);
}

/**
 * 读取 ParaX 状态根目录
 * @returns 规范状态根目录
 */
function stateRoot(): string {
    return resolve(
        process.env["PARAX_STATE_ROOT"] ?? join(process.env.HOME ?? homedir(), ".parax"),
    );
}

/**
 * 在测试指定的发布阶段终止当前进程
 * @param point 当前发布阶段
 */
function interruptPlanPublish(point: PlanPublishFailpoint): void {
    if (
        process.env["NODE_ENV"] === "test"
        && process.env["PARAX_TEST_PLAN_PUBLISH_FAIL_AT"] === point
    ) {
        process.kill(process.pid, "SIGKILL");
    }
}

/**
 * 构建新计划持久化写入的测试阶段回调
 * @returns 测试启用时的阶段回调
 */
function planPublishLifecycle(): DurableAtomicWriteLifecycle | undefined {
    if (process.env["NODE_ENV"] !== "test") {
        return undefined;
    }
    const point = process.env["PARAX_TEST_PLAN_PUBLISH_FAIL_AT"];
    if (
        point !== "before-write"
        && point !== "during-temp-write"
        && point !== "before-rename"
        && point !== "after-rename"
        && point !== "before-readback"
    ) {
        return undefined;
    }
    return {
        afterPartialWrite: () => interruptPlanPublish("during-temp-write"),
        beforeRename: () => interruptPlanPublish("before-rename"),
        afterRename: () => interruptPlanPublish("after-rename"),
    };
}

/**
 * 清理计划目录中已死亡进程遗留的发布临时文件
 * @param directory 当前项目的计划目录
 */
function cleanupPlanFamilyAtomicTemps(directory: string): void {
    if (!existsSync(directory)) {
        return;
    }
    for (const name of readdirSync(directory)) {
        const match = PLAN_FAMILY_ATOMIC_TEMP.exec(name);
        if (!match || !PLAN_FILE_PATTERN.test(match[1]!)) {
            continue;
        }
        const ownerPid = Number(match[2]);
        try {
            process.kill(ownerPid, 0);
            continue;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
                continue;
            }
        }
        rmSync(join(directory, name), {force: true});
    }
}

/**
 * 清理指定计划路径遗留的受管原子替换临时文件
 * @param path 计划或暂存文件路径
 */
function cleanupPlanAtomicTemps(path: string): void {
    const parent = dirname(path);
    if (!existsSync(parent)) {
        return;
    }
    const prefix = `${basename(path)}.`;
    for (const name of readdirSync(parent)) {
        if (
            name.startsWith(prefix)
            && PLAN_ATOMIC_TEMP_SUFFIX.test(name.slice(prefix.length))
        ) {
            rmSync(join(parent, name), {force: true});
        }
    }
}

/**
 * 清理计划修订暂存目录中可识别的中断临时文件
 */
function cleanupPlanStagedAtomicTemps(): void {
    const directory = join(stateRoot(), "tmp");
    if (!existsSync(directory)) {
        return;
    }
    for (const name of readdirSync(directory)) {
        const match = PLAN_STAGED_ATOMIC_TEMP.exec(name);
        if (!match) {
            continue;
        }
        const ownerPid = Number(match[1]);
        try {
            process.kill(ownerPid, 0);
            continue;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
                continue;
            }
        }
        rmSync(join(directory, name), {force: true});
    }
}

/**
 * 校验现有计划位于当前项目的规范目录
 * @param rawPlanPath 待校验的计划路径
 * @returns 规范计划路径
 */
function validateExistingPlanPath(rawPlanPath: string): string {
    const root = repositoryRoot();
    const planPath = resolve(rawPlanPath);
    if (
        dirname(planPath) !== projectPlanDir(root)
        || !PLAN_FILE_PATTERN.test(basename(planPath))
    ) {
        throw new Error("PLAN: INVALID_PLAN_PATH");
    }
    return planPath;
}

/**
 * 校验 Autoplan 恢复点位于当前项目且保存了指定计划
 * @param rawRestorePath 待校验的恢复点路径
 * @param expectedPlan 恢复点应保存的完整计划正文
 * @returns 规范恢复点路径
 */
function validateRestorePointPath(rawRestorePath: string, expectedPlan: string): string {
    const root = repositoryRoot();
    const restorePath = resolve(rawRestorePath);
    const filename = parsePlanRestoreFilename(basename(restorePath));
    if (
        dirname(restorePath) !== projectPlanDir(root)
        || !filename
        || !existsSync(restorePath)
    ) {
        throw new Error("PLAN: INVALID_RESTORE_POINT_PATH");
    }
    const restore = parsePlanRestoreArtifact(read(restorePath, "RESTORE_POINT"));
    if (
        sanitizeBranch(restore.branch) !== filename.branch
        || restore.originalPlan !== expectedPlan
    ) {
        throw new Error("PLAN: RESTORE_POINT_MISMATCH");
    }
    return restorePath;
}

/**
 * 校验完整计划修订使用的临时正文路径身份
 * @param rawPlanPath 待校验的临时计划路径
 * @returns 规范临时计划路径
 */
function validateStagedPlanIdentity(rawPlanPath: string): string {
    const planPath = resolve(rawPlanPath);
    if (
        dirname(planPath) !== join(stateRoot(), "tmp")
        || !/^plan-revision-[1-9]\d*-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.md$/.test(basename(planPath))
    ) {
        throw new Error("PLAN: INVALID_STAGED_PLAN_PATH");
    }
    return planPath;
}

/**
 * 校验完整计划修订使用的临时正文路径
 * @param rawPlanPath 待校验的临时计划路径
 * @returns 规范临时计划路径
 */
function validateStagedPlanPath(rawPlanPath: string): string {
    const planPath = validateStagedPlanIdentity(rawPlanPath);
    if (!existsSync(planPath)) {
        throw new Error("PLAN: INVALID_STAGED_PLAN_PATH");
    }
    return planPath;
}

/**
 * 在目标锁内保存计划修订的正文副本
 * @param rawPlanPath 当前计划路径
 * @returns 正式计划和临时正文路径
 */
function preparePlanRevision(rawPlanPath: string): PlanRevisionPaths {
    const planPath = validateExistingPlanPath(rawPlanPath);
    return withFileLock(planPath, "parax plan revision", () => {
        cleanupPlanStagedAtomicTemps();
        const current = read(planPath, "PLAN");
        assertPlanShape(current);
        const token = `${process.pid}-${randomUUID()}`;
        const bodyPath = join(stateRoot(), "tmp", `plan-revision-${token}.md`);
        try {
            writeFileAtomic(bodyPath, current, 0o600);
            const persistedBody = read(bodyPath, "PLAN_REVISION");
            assertPlanShape(persistedBody);
            if (persistedBody !== current) {
                throw new Error("PLAN: REVISION_PREPARATION_VERIFICATION_FAILED");
            }
        } catch (error) {
            rmSync(bodyPath, {force: true});
            throw error;
        }
        return {planPath, bodyPath};
    });
}

/**
 * 查找当前分支最近修改的规范计划
 * @param planDir 当前项目的计划目录
 * @param branchKey 文件名中的分支片段
 * @returns 最近计划的文件名或空值
 */
function latestBranchPlanFilename(planDir: string, branchKey: string): string | null {
    const candidates = readdirSync(planDir).flatMap((name) => {
        const matched = PLAN_FILE_PATTERN.exec(name);
        if (!matched) {
            return [];
        }
        const suffix = `-plan-${matched[1]}.md`;
        if (!name.slice(0, -suffix.length).endsWith(`-${branchKey}`)) {
            return [];
        }
        const path = join(planDir, name);
        const stats = lstatSync(path);
        if (!stats.isFile()) {
            throw new Error("PLAN: INVALID_PRIOR_PLAN");
        }
        return [{name, modifiedAt: stats.mtimeMs}];
    }).sort((left, right) => (
        right.modifiedAt - left.modifiedAt
        || right.name.localeCompare(left.name)
    ));
    const prior = candidates[0];
    if (!prior) {
        return null;
    }
    snapshotDurablePlan(join(planDir, prior.name));
    return prior.name;
}

/**
 * 校验语义输入并发布一个新计划
 * @param inputPath 计划基础正文语义输入路径
 * @returns 已发布的规范计划路径
 */
function publishNewPlan(inputPath: string): string {
    const root = repositoryRoot();
    const branch = gitOutput(["branch", "--show-current"], root);
    if (!branch) {
        throw new Error("PLAN: DETACHED_HEAD");
    }
    const draft = readPlanBaseDraft(inputPath, false);
    const user = slugify(gitOutput(["config", "user.name"], root) || "unknown");
    const branchKey = sanitizeBranch(branch);
    const planDir = projectPlanDir(root);
    const allocationLock = join(planDir, ".parax-plan-create");

    return withFileLock(allocationLock, "parax plan allocation", () => {
        cleanupPlanFamilyAtomicTemps(planDir);
        const supersedes = latestBranchPlanFilename(planDir, branchKey);
        const content = replacePlanBase("# Plan\n", {...draft, supersedes});
        assertPlanShape(content);
        const now = Date.now();
        for (let offset = 0; offset < NEW_PLAN_ALLOCATION_ATTEMPTS; offset++) {
            const stamp = planTimestamp(new Date(now + offset * 1_000));
            const planPath = join(planDir, `${user}-${branchKey}-plan-${stamp}.md`);
            if (existsSync(planPath)) {
                continue;
            }
            writeVerifiedPlan(planPath, content);
            return planPath;
        }
        throw new Error("PLAN: NAME_ALLOCATION_EXHAUSTED");
    });
}

/**
 * 读取计划或区段文件
 * @param path 文件路径
 * @param label 错误标签
 * @returns 文件内容
 */
function read(path: string, label: string): string {
    let stats;
    try {
        stats = lstatSync(path);
    } catch {
        throw new Error(`UNREADABLE_${label}: ${path}`);
    }
    if (!stats.isFile()) {
        throw new Error(`INVALID_${label}: expected a regular file`);
    }
    if (stats.size > MAX_PLAN_TEXT_BYTES) {
        throw new Error(`INVALID_${label}: exceeds ${MAX_PLAN_TEXT_BYTES} bytes`);
    }
    let content: string;
    try {
        const bytes = readFileSync(path);
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`INVALID_${label}: invalid UTF-8`);
    }
    if (content.includes("\0") || content.includes("\r")) {
        throw new Error(`INVALID_${label}: expected LF text without NUL`);
    }
    return content;
}

/**
 * 读取临时语义数据中的 JSON 值
 * @param path 临时数据路径
 * @param label 错误标签
 * @returns 已解析但尚未细化类型的值
 */
function readJson(path: string, label: string): unknown {
    const content = read(path, label);
    try {
        return JSON.parse(content);
    } catch {
        throw new Error(`INVALID_${label}: expected JSON`);
    }
}

/**
 * 校验对象只含指定字段且没有缺项
 * @param value 待校验值
 * @param fields 固定字段列表
 * @param label 错误标签
 * @returns 可按字符串索引的对象
 */
function closedObject(
    value: unknown,
    fields: readonly string[],
    label: string,
): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error(`INVALID_${label}: expected object`);
    }
    const record = value as Record<string, unknown>;
    const actual = Object.keys(record).sort();
    const expected = [...fields].sort();
    if (actual.join(",") !== expected.join(",")) {
        throw new Error(`INVALID_${label}: expected only ${fields.join(", ")}`);
    }
    return record;
}

/**
 * 解析失败模式的结构化临时数据
 * @param path 临时数据路径
 * @returns 失败模式记录
 */
function readFailureModeDrafts(path: string): FailureMode[] {
    const value = readJson(path, "FAILURE_MODES_INPUT");
    if (!Array.isArray(value) || value.length === 0) {
        throw new Error("INVALID_FAILURE_MODES_INPUT: expected non-empty array");
    }
    const fields = ["codePath", "failure", "rescued", "rescueAction", "userSees", "test"];
    return value.map((entry, index) => {
        const row = closedObject(entry, fields, "FAILURE_MODES_INPUT");
        if (fields.some((field) => typeof row[field] !== "string")) {
            throw new Error(`INVALID_FAILURE_MODES_INPUT: row ${index + 1} requires string fields`);
        }
        if (!/^(yes|no|partial)$/.test(row["rescued"] as string)) {
            throw new Error(`INVALID_FAILURE_MODES_INPUT: row ${index + 1} has invalid rescued value`);
        }
        return row as unknown as FailureMode;
    });
}

/**
 * 解析实施任务的结构化临时数据
 * @param path 临时数据路径
 * @returns 实施任务和空任务说明
 */
function readImplementationTaskDrafts(
    path: string,
): {tasks: ImplementationTaskDraft[]; placeholder: string | null} {
    const root = closedObject(
        readJson(path, "IMPLEMENTATION_TASKS_INPUT"),
        ["tasks", "placeholder"],
        "IMPLEMENTATION_TASKS_INPUT",
    );
    if (!Array.isArray(root["tasks"])) {
        throw new Error("INVALID_IMPLEMENTATION_TASKS_INPUT: tasks must be an array");
    }
    if (root["placeholder"] !== null && typeof root["placeholder"] !== "string") {
        throw new Error("INVALID_IMPLEMENTATION_TASKS_INPUT: placeholder must be string or null");
    }
    const fields = ["checked", "priority", "component", "title", "surfacedBy", "files", "verify"];
    const tasks = root["tasks"].map((entry, index) => {
        const row = closedObject(entry, fields, "IMPLEMENTATION_TASKS_INPUT");
        if (
            typeof row["checked"] !== "boolean"
            || typeof row["priority"] !== "string"
            || !/^(P1|P2|P3)$/.test(row["priority"])
            || typeof row["component"] !== "string"
            || typeof row["title"] !== "string"
            || typeof row["surfacedBy"] !== "string"
            || !Array.isArray(row["files"])
            || row["files"].some((file) => typeof file !== "string")
            || typeof row["verify"] !== "string"
        ) {
            throw new Error(`INVALID_IMPLEMENTATION_TASKS_INPUT: row ${index + 1} has invalid fields`);
        }
        return row as unknown as ImplementationTaskDraft;
    });
    return {
        tasks,
        placeholder: root["placeholder"] as string | null,
    };
}

/**
 * 汇总 Autoplan 三个阶段保留的任务语义输入
 * @param planPath 完整暂存计划路径
 * @param inputPaths 按固定阶段顺序排列的输入路径
 */
function aggregateAutoplanTaskInputs(
    planPath: string,
    inputPaths: readonly string[],
): void {
    if (inputPaths.length !== AUTOPLAN_TASK_PHASES.length) {
        throw new Error("PLAN: INVALID_AUTOPLAN_TASK_INPUTS");
    }
    const priorityOrder = {P1: 0, P2: 1, P3: 2} as const;
    const candidates = AUTOPLAN_TASK_PHASES.flatMap((phase, phaseIndex) => {
        const inputPath = inputPaths[phaseIndex]!;
        if (phase === "design-review" && inputPath === "none") {
            return [];
        }
        if (inputPath === "none") {
            throw new Error(`PLAN: AUTOPLAN_TASK_INPUT_REQUIRED: ${phase}`);
        }
        return readImplementationTaskDrafts(inputPath).tasks.map((task) => {
            const prefix = `${phase} — `;
            if (!task.surfacedBy.startsWith(prefix) || task.surfacedBy.slice(prefix.length).trim() === "") {
                throw new Error(`PLAN: AUTOPLAN_TASK_PHASE_MISMATCH: ${phase}`);
            }
            return {task, phaseIndex};
        });
    }).sort((left, right) => (
        priorityOrder[left.task.priority] - priorityOrder[right.task.priority]
        || left.phaseIndex - right.phaseIndex
        || left.task.component.localeCompare(right.task.component)
        || left.task.title.localeCompare(right.task.title)
    ));
    const tasks: ImplementationTaskDraft[] = [];
    const seen = new Set<string>();
    for (const {task} of candidates) {
        const key = JSON.stringify([task.component, [...task.files].sort(), task.title]);
        if (!seen.has(key)) {
            seen.add(key);
            tasks.push(task);
        }
    }
    rewritePlan(planPath, (plan) => replaceImplementationTasks(
        plan,
        tasks,
        tasks.length === 0 ? "No tasks emitted from any Autoplan review phase." : null,
    ));
}

/**
 * 解析决策审计的结构化临时数据
 * @param path 临时数据路径
 * @returns 不含序号的决策审计记录
 */
function readDecisionAuditDraft(path: string): DecisionAuditDraft {
    const fields = ["phase", "decision", "classification", "principle", "rationale"];
    const row = closedObject(
        readJson(path, "DECISION_AUDIT_INPUT"),
        fields,
        "DECISION_AUDIT_INPUT",
    );
    if (fields.some((field) => typeof row[field] !== "string")) {
        throw new Error("INVALID_DECISION_AUDIT_INPUT: expected string fields");
    }
    return row as unknown as DecisionAuditDraft;
}

/**
 * 解析计划基础正文的结构化临时数据
 * @param path 临时数据路径
 * @param includeMetadata 输入是否包含 TypeScript 管理的元数据
 * @returns 关联元数据、独立复核证据和十四个可选正文节点
 */
function readPlanBaseDraft(path: string, includeMetadata = true): PlanBaseDraft {
    const fields = [
        ...(includeMetadata ? ["supersedes", "restorePoint"] : []),
        "sections",
        "independentReviewEvidence",
    ];
    const root = closedObject(
        readJson(path, "PLAN_INPUT"),
        fields,
        "PLAN_INPUT",
    );
    const stringFields = [
        ...(includeMetadata ? ["supersedes", "restorePoint"] : []),
        "independentReviewEvidence",
    ];
    for (const field of stringFields) {
        if (root[field] !== null && typeof root[field] !== "string") {
            throw new Error(`INVALID_PLAN_INPUT: ${field} must be string or null`);
        }
    }
    const sectionFields = PLAN_BASE_SECTION_FIELDS.map(([field]) => field);
    const sections = closedObject(root["sections"], sectionFields, "PLAN_INPUT_SECTIONS");
    for (const field of sectionFields) {
        if (sections[field] !== null && typeof sections[field] !== "string") {
            throw new Error(`INVALID_PLAN_INPUT: sections.${field} must be string or null`);
        }
    }
    return {
        supersedes: includeMetadata ? root["supersedes"] as string | null : null,
        restorePoint: includeMetadata ? root["restorePoint"] as string | null : null,
        sections: sections as PlanBaseDraft["sections"],
        independentReviewEvidence: root["independentReviewEvidence"] as string | null,
    };
}

/**
 * 校验 CASE 正文和视觉目标
 * @param body CASE 正文
 * @param plan 可选计划正文
 * @returns CASE 问题列表
 */
function caseProblems(body: string, plan?: string): string[] {
    const shape = checkCaseShape(body).map((problem) =>
        `INVALID_CASE${problem.block ? ` ${problem.block}` : ""}: ${problem.problem}`
    );
    const approvedRunIds = plan === undefined
        ? undefined
        : extractDesignEvidence(plan).approvedMockups.map((mockup) => mockup.runId);
    return [
        ...shape,
        ...checkCaseVisualTargets(body, approvedRunIds).map((problem) =>
            `INVALID_CASE_VISUAL_TARGET: ${problem}`
        ),
    ];
}

/**
 * 断言计划正文符合固定产物结构
 * @param text 计划正文
 */
function assertPlanShape(text: string): void {
    const problems = checkPlanArtifactShape(text);
    if (problems.length > 0) {
        throw new Error(problems.map((problem) => `INVALID_PLAN_ARTIFACT: ${problem}`).join("\n"));
    }
}

/**
 * 原子写入并严格回读完整计划
 * @param path 计划路径
 * @param content 规范计划正文
 */
function writeVerifiedPlan(path: string, content: string): void {
    assertPlanShape(content);
    cleanupPlanAtomicTemps(path);
    let mode = 0o600;
    try {
        const stats = lstatSync(path);
        if (!stats.isFile()) {
            throw new Error("PLAN: WRITE_TARGET_NOT_REGULAR");
        }
        mode = stats.mode & 0o777;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            throw error;
        }
    }
    interruptPlanPublish("before-write");
    writeFileAtomicDurable(path, content, mode, planPublishLifecycle());
    interruptPlanPublish("before-readback");
    const persisted = read(path, "PLAN");
    assertPlanShape(persisted);
    if (persisted !== content) {
        throw new Error("PLAN: WRITE_VERIFICATION_FAILED");
    }
}

/**
 * 在锁内读取并解析完整计划快照
 * @param planPath 计划路径
 * @returns 固定字段顺序的计划快照
 */
function snapshotPlan(planPath: string): PlanSnapshot {
    const resolvedPlanPath = resolve(planPath);
    return withFileLock(resolvedPlanPath, "parax plan snapshot", () => {
        cleanupPlanAtomicTemps(resolvedPlanPath);
        const body = read(resolvedPlanPath, "PLAN");
        assertPlanShape(body);
        const caseReport = extractCaseReport(body);
        if (caseReport !== null) {
            const problems = caseProblems(caseReport, body);
            if (problems.length > 0) {
                throw new Error(problems.join("\n"));
            }
        }
        return {
            planPath: resolvedPlanPath,
            body,
            planBase: extractPlanBase(body),
            failureModes: extractFailureModes(body),
            implementationTasks: extractImplementationTasks(body),
            decisionAuditTrail: extractDecisionAuditTrail(body),
            caseReport,
            designEvidence: extractDesignEvidence(body),
            proposedDesign: extractProposedDesign(body),
            approvedDesignDirection: extractApprovedDesignDirection(body),
        };
    });
}

/**
 * 在锁内读取并解析当前项目中的规范计划
 * @param rawPlanPath 规范计划路径
 * @returns 固定字段顺序的计划快照
 */
function snapshotDurablePlan(rawPlanPath: string): PlanSnapshot {
    return snapshotPlan(validateExistingPlanPath(rawPlanPath));
}

/**
 * 校验相关计划搜索使用的关键词参数
 * @param values 一至五个固定字符串关键词
 * @returns 已校验的关键词
 */
function validateRelatedPlanKeywords(values: readonly string[]): string[] {
    if (
        values.length < 1
        || values.length > 5
        || values.some((keyword) => keyword.trim() === "" || keyword !== keyword.trim())
    ) {
        throw new Error("INVALID_RELATED_PLAN_KEYWORDS: expected 1-5 trimmed strings");
    }
    if (new Set(values.map((keyword) => keyword.toLocaleLowerCase("en-US"))).size !== values.length) {
        throw new Error("INVALID_RELATED_PLAN_KEYWORDS: keywords must be unique");
    }
    return [...values];
}

/**
 * 严格解析当前项目中的全部计划候选
 * @returns 按文件名排序的完整计划快照
 */
function listDurablePlanSnapshots(): PlanSnapshot[] {
    const root = repositoryRoot();
    const planDir = projectPlanDir(root);
    let stats;
    try {
        stats = lstatSync(planDir);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return [];
        }
        throw new Error(`PLAN: UNREADABLE_PLAN_DIRECTORY: ${planDir}`);
    }
    if (!stats.isDirectory()) {
        throw new Error("PLAN: INVALID_PLAN_DIRECTORY");
    }
    return readdirSync(planDir)
        .filter((name) => PLAN_FILE_PATTERN.test(name))
        .sort()
        .map((name) => snapshotDurablePlan(join(planDir, name)));
}

/**
 * 严格解析后按固定字符串筛选相关计划
 * @param values 一至五个关键词参数
 * @returns 按文件名排序的相关计划快照
 */
function relatedDurablePlans(values: readonly string[]): PlanSnapshot[] {
    const keywords = validateRelatedPlanKeywords(values)
        .map((keyword) => keyword.toLocaleLowerCase("en-US"));
    const plans = listDurablePlanSnapshots();
    return plans.filter(({planBase}) => {
        const searchable = JSON.stringify({
            sections: planBase.sections,
            independentReviewEvidence: planBase.independentReviewEvidence,
        }).toLocaleLowerCase("en-US");
        return keywords.some((keyword) => searchable.includes(keyword));
    });
}

/**
 * 在锁内校验并原子改写完整计划
 * @param planPath 计划文件路径
 * @param replace 计划替换函数
 */
function rewritePlan(
    planPath: string,
    replace: (plan: string) => string,
): void {
    withFileLock(planPath, "parax plan artifact", () => {
        const plan = read(planPath, "PLAN");
        assertPlanShape(plan);
        const next = replace(plan);
        writeVerifiedPlan(planPath, next);
    });
}

/**
 * 校验替换前后结构并在锁内原子写入区段
 * @param planPath 计划文件路径
 * @param bodyPath 区段文件路径
 * @param replace 区段替换函数
 */
function rewrite(
    planPath: string,
    bodyPath: string,
    replace: (plan: string, body: string) => string,
): void {
    const body = read(bodyPath, "SECTION");
    rewritePlan(planPath, (plan) => replace(plan, body));
}

/**
 * 替换计划中的已批准原型表
 * @param planPath 计划文件路径
 * @param bodyPath 原型表文件路径
 * @param designRunId 设计运行编号
 */
function replaceMockups(planPath: string, bodyPath: string, designRunId: string): void {
    const body = read(bodyPath, "APPROVED_MOCKUPS");
    withFileLock(planPath, "parax plan artifact", () => {
        const plan = read(planPath, "PLAN");
        assertPlanShape(plan);
        const next = replaceApprovedMockups(plan, body, designRunId);
        writeVerifiedPlan(planPath, next);
    });
}

/**
 * 使用完整临时正文替换计划文件
 * @param planPath 计划文件路径
 * @param bodyPath 临时正文路径
 */
function replacePlan(planPath: string, bodyPath: string): void {
    const canonicalPlan = validateExistingPlanPath(planPath);
    const canonicalBody = validateStagedPlanPath(bodyPath);
    withFileLock(canonicalBody, "parax staged plan publication", () => {
        const revised = read(canonicalBody, "PLAN_REVISION");
        assertPlanShape(revised);
        const caseBody = extractCaseReport(revised);
        if (caseBody !== null) {
            const problems = caseProblems(caseBody, revised);
            if (problems.length > 0) {
                throw new Error(problems.join("\n"));
            }
        }
        withFileLock(canonicalPlan, "parax plan revision", () => {
            const current = read(canonicalPlan, "PLAN");
            assertPlanShape(current);
            if (current !== revised) {
                writeVerifiedPlan(canonicalPlan, revised);
            }
            rmSync(canonicalBody, {force: true});
        });
    });
}

/**
 * 执行计划产物读取校验或替换命令
 * @returns 进程退出码
 */
function main(): number {
    const command = process.argv[2] ?? "";
    if (command === "new-publish") {
        if (process.argv.length !== 4) {
            throw new Error(
                "usage: parax-plan-artifact.ts new-publish <input.json>",
            );
        }
        const published = publishNewPlan(process.argv[3]!);
        process.stdout.write(`PLAN_PUBLISHED=${published}\n`);
        return 0;
    }
    if (command === "revision-prepare") {
        if (process.argv.length !== 4) {
            throw new Error(
                "usage: parax-plan-artifact.ts revision-prepare <plan.md>",
            );
        }
        const prepared = preparePlanRevision(process.argv[3]!);
        process.stdout.write(
            `PLAN_PUBLICATION_MODE=revise\nPLAN_FILE=${prepared.planPath}\nPLAN_TEMP=${prepared.bodyPath}\n`,
        );
        return 0;
    }
    if (command === "related-durable") {
        const keywords = process.argv.slice(3);
        if (keywords.length < 1 || keywords.length > 5) {
            throw new Error(
                "usage: parax-plan-artifact.ts related-durable <keyword> [keyword...]",
            );
        }
        process.stdout.write(`${JSON.stringify({plans: relatedDurablePlans(keywords)})}\n`);
        return 0;
    }
    const planPath = process.argv[3] ?? "";
    if (planPath === "") {
        throw new Error(
            "usage: parax-plan-artifact.ts <new-publish <input.json> | revision-prepare <plan.md> | related-durable <keyword> [keyword...] | snapshot|snapshot-durable|read|read-durable|check|check-durable|plan-base-read|case-read|design-read|failure-modes-read|implementation-tasks-read|decision-audit-read|design-proposal-read|design-direction-read|plan-base-replace-staged|restore-point-replace-staged|failure-modes-replace-staged|implementation-tasks-replace-staged|implementation-tasks-merge-staged|implementation-tasks-aggregate-autoplan-staged|decision-audit-append-staged|case-replace|case-replace-staged|report-replace|report-replace-staged|design-proposal-replace|design-proposal-replace-staged|design-direction-replace|design-direction-replace-staged|mockups-render|mockups-replace|mockups-replace-staged|plan-replace> <plan.md> [body.md] [design-run-id]",
        );
    }
    if ((command === "snapshot" || command === "snapshot-durable") && process.argv.length === 4) {
        const snapshot = command === "snapshot-durable"
            ? snapshotDurablePlan(planPath)
            : snapshotPlan(planPath);
        process.stdout.write(`${JSON.stringify(snapshot)}\n`);
        return 0;
    }
    if (
        command === "implementation-tasks-aggregate-autoplan-staged"
        && process.argv.length === 7
    ) {
        const target = validateStagedPlanPath(planPath);
        aggregateAutoplanTaskInputs(target, process.argv.slice(4, 7));
        process.stdout.write("AUTOPLAN_IMPLEMENTATION_TASKS_AGGREGATED\n");
        return 0;
    }
    if ((command === "check" || command === "check-durable") && process.argv.length === 4) {
        const checkedPath = command === "check-durable"
            ? validateExistingPlanPath(planPath)
            : planPath;
        assertPlanShape(read(checkedPath, "PLAN"));
        process.stdout.write("VALID_PLAN_ARTIFACT\n");
        return 0;
    }
    if ((command === "read" || command === "read-durable") && process.argv.length === 4) {
        const readablePath = command === "read-durable"
            ? validateExistingPlanPath(planPath)
            : planPath;
        const plan = read(readablePath, "PLAN");
        assertPlanShape(plan);
        process.stdout.write(plan);
        return 0;
    }
    if (command === "plan-base-read" && process.argv.length === 4) {
        const base = withFileLock(planPath, "parax plan base read", () => {
            const plan = read(planPath, "PLAN");
            assertPlanShape(plan);
            return extractPlanBase(plan);
        });
        process.stdout.write(`${JSON.stringify(base)}\n`);
        return 0;
    }
    if (
        (
            command === "failure-modes-read"
            || command === "implementation-tasks-read"
            || command === "decision-audit-read"
        )
        && process.argv.length === 4
    ) {
        const plan = read(planPath, "PLAN");
        assertPlanShape(plan);
        const value = command === "failure-modes-read"
            ? extractFailureModes(plan)
            : command === "implementation-tasks-read"
                ? extractImplementationTasks(plan)
                : extractDecisionAuditTrail(plan);
        if (value === null) {
            const marker = command === "failure-modes-read"
                ? "NO_FAILURE_MODES"
                : command === "implementation-tasks-read"
                    ? "NO_IMPLEMENTATION_TASKS"
                    : "NO_DECISION_AUDIT_TRAIL";
            process.stdout.write(`${marker}\n`);
            return 3;
        }
        process.stdout.write(`${JSON.stringify(value)}\n`);
        return 0;
    }
    if (command === "case-read" && process.argv.length === 4) {
        const plan = read(planPath, "PLAN");
        assertPlanShape(plan);
        const body = extractCaseReport(plan);
        if (body === null) {
            process.stdout.write("NO_CASE\n");
            return 3;
        }
        process.stdout.write(body);
        return 0;
    }
    if (command === "design-read" && process.argv.length === 4) {
        const plan = read(planPath, "PLAN");
        assertPlanShape(plan);
        process.stdout.write(`${JSON.stringify(extractDesignEvidence(plan))}\n`);
        return 0;
    }
    if (
        (command === "design-proposal-read" || command === "design-direction-read")
        && process.argv.length === 4
    ) {
        const plan = read(planPath, "PLAN");
        assertPlanShape(plan);
        const body = command === "design-proposal-read"
            ? extractProposedDesign(plan)
            : extractApprovedDesignDirection(plan);
        if (body === null) {
            process.stdout.write(command === "design-proposal-read" ? "NO_DESIGN_PROPOSAL\n" : "NO_DESIGN_DIRECTION\n");
            return 3;
        }
        process.stdout.write(body);
        return 0;
    }
    const bodyPath = process.argv[4] ?? "";
    if (
        command === "restore-point-replace-staged"
        && bodyPath !== ""
        && process.argv.length === 5
    ) {
        const target = validateStagedPlanPath(planPath);
        rewritePlan(target, (plan) => {
            const restorePoint = validateRestorePointPath(bodyPath, plan);
            return replacePlanRestorePoint(plan, restorePoint);
        });
        process.stdout.write("PLAN_RESTORE_POINT_REPLACED\n");
        return 0;
    }
    if (
        (
            command === "plan-base-replace-staged"
            || command === "failure-modes-replace-staged"
            || command === "implementation-tasks-replace-staged"
            || command === "implementation-tasks-merge-staged"
            || command === "decision-audit-append-staged"
        )
        && bodyPath !== ""
        && process.argv.length === 5
    ) {
        const target = validateStagedPlanPath(planPath);
        if (command === "plan-base-replace-staged") {
            const input = readPlanBaseDraft(bodyPath);
            rewritePlan(target, (plan) => replacePlanBase(plan, input));
            process.stdout.write("PLAN_BASE_REPLACED\n");
            return 0;
        }
        if (command === "failure-modes-replace-staged") {
            const rows = readFailureModeDrafts(bodyPath);
            rewritePlan(target, (plan) => replaceFailureModes(plan, rows));
            process.stdout.write("FAILURE_MODES_REPLACED\n");
            return 0;
        }
        if (
            command === "implementation-tasks-replace-staged"
            || command === "implementation-tasks-merge-staged"
        ) {
            const input = readImplementationTaskDrafts(bodyPath);
            rewritePlan(
                target,
                (plan) => command === "implementation-tasks-merge-staged"
                    ? mergeImplementationTasks(plan, input.tasks, input.placeholder)
                    : replaceImplementationTasks(plan, input.tasks, input.placeholder),
            );
            process.stdout.write(
                command === "implementation-tasks-merge-staged"
                    ? "IMPLEMENTATION_TASKS_MERGED\n"
                    : "IMPLEMENTATION_TASKS_REPLACED\n",
            );
            return 0;
        }
        const draft = readDecisionAuditDraft(bodyPath);
        rewritePlan(target, (plan) => appendDecisionAuditRow(plan, draft));
        process.stdout.write("DECISION_AUDIT_APPENDED\n");
        return 0;
    }
    if (
        command === "mockups-render"
        || command === "mockups-replace"
        || command === "mockups-replace-staged"
    ) {
        const designRunId = process.argv[5] ?? "";
        if (bodyPath === "" || designRunId === "" || process.argv.length !== 6) {
            throw new Error(
                `usage: parax-plan-artifact.ts ${command} <plan.md> <body.md> <design-run-id>`,
            );
        }
        if (command === "mockups-render") {
            const plan = read(planPath, "PLAN");
            assertPlanShape(plan);
            const next = upsertApprovedMockups(plan, read(bodyPath, "APPROVED_MOCKUPS"), designRunId);
            assertPlanShape(next);
            process.stdout.write(next);
            return 0;
        }
        const target = command === "mockups-replace-staged"
            ? validateStagedPlanPath(planPath)
            : validateExistingPlanPath(planPath);
        replaceMockups(target, bodyPath, designRunId);
        process.stdout.write("APPROVED_MOCKUPS_REPLACED\n");
        return 0;
    }
    if (command === "plan-replace") {
        if (bodyPath === "" || process.argv.length !== 5) {
            throw new Error(
                "usage: parax-plan-artifact.ts plan-replace <plan.md> <body.md>",
            );
        }
        replacePlan(planPath, bodyPath);
        process.stdout.write("PLAN_REPLACED\n");
        return 0;
    }
    if (bodyPath === "" || process.argv.length !== 5) {
        throw new Error(
            "usage: parax-plan-artifact.ts <case-replace|case-replace-staged|report-replace|report-replace-staged|design-proposal-replace|design-proposal-replace-staged|design-direction-replace|design-direction-replace-staged> <plan.md> <body.md>",
        );
    }
    if (command === "case-replace" || command === "case-replace-staged") {
        const target = command.endsWith("-staged")
            ? validateStagedPlanPath(planPath)
            : validateExistingPlanPath(planPath);
        const body = read(bodyPath, "CASE");
        withFileLock(target, "parax plan artifact", () => {
            const plan = read(target, "PLAN");
            assertPlanShape(plan);
            const problems = caseProblems(body, plan);
            if (problems.length > 0) {
                throw new Error(problems.join("\n"));
            }
            const next = replaceCaseReport(plan, body);
            writeVerifiedPlan(target, next);
        });
        process.stdout.write("CASE_REPLACED\n");
        return 0;
    }
    if (command === "report-replace" || command === "report-replace-staged") {
        const target = command.endsWith("-staged")
            ? validateStagedPlanPath(planPath)
            : validateExistingPlanPath(planPath);
        rewrite(target, bodyPath, replaceReviewReport);
        process.stdout.write("REVIEW_REPORT_REPLACED\n");
        return 0;
    }
    if (command === "design-proposal-replace" || command === "design-proposal-replace-staged") {
        const target = command.endsWith("-staged")
            ? validateStagedPlanPath(planPath)
            : validateExistingPlanPath(planPath);
        const input = readDesignSystemInputFile(bodyPath, "DESIGN_PROPOSAL_INPUT");
        rewritePlan(target, (plan) => {
            const current = extractProposedDesign(plan);
            const design = renderDesignSystemInput(
                input,
                current === null ? null : parseDesignSystem(current),
            );
            return replaceProposedDesign(plan, design.content);
        });
        process.stdout.write("DESIGN_PROPOSAL_REPLACED\n");
        return 0;
    }
    if (command === "design-direction-replace" || command === "design-direction-replace-staged") {
        const target = command.endsWith("-staged")
            ? validateStagedPlanPath(planPath)
            : validateExistingPlanPath(planPath);
        rewrite(target, bodyPath, replaceApprovedDesignDirection);
        process.stdout.write("DESIGN_DIRECTION_REPLACED\n");
        return 0;
    }
    throw new Error(`unknown command: ${command}`);
}

if (import.meta.main) {
    try {
        process.exitCode = main();
    } catch (error) {
        process.stderr.write(`${(error as Error).message}\n`);
        process.exitCode = 2;
    }
}
