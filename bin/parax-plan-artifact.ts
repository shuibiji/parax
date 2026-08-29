#!/usr/bin/env bun
/**
 * @fileoverview 校验并原子更新计划产物中的固定区段
 */

import {execFileSync} from "node:child_process";
import {createHash, randomUUID} from "node:crypto";
import {existsSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, join, resolve} from "node:path";
import {checkCaseShape} from "../lib/bdd-case-shape.ts";
import {checkCaseVisualTargets} from "../lib/case-visual-target.ts";
import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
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
    PLAN_BASE_SECTION_FIELDS,
    PLAN_FILE_PATTERN,
    PLAN_GATE_TYPES,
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
import type {
    DecisionAuditDraft,
    FailureMode,
    ImplementationTaskDraft,
    PlanBaseDraft,
} from "../lib/plan-artifact.ts";
import {sanitizeBranch, slugify} from "./parax-slug.ts";

// 同一秒内分配计划文件名的最大尝试次数
const NEW_PLAN_ALLOCATION_ATTEMPTS = 60;

/**
 * 新计划的最终路径和暂存路径
 */
interface NewPlanPaths {
    planPath: string;
    bodyPath: string;
}

/**
 * 完整计划修订使用的基线记录
 */
interface PlanRevisionBase {
    planPath: string;
    sha256: string;
}

/**
 * 完整计划修订的暂存路径
 */
interface PlanRevisionPaths extends NewPlanPaths {
    basePath: string;
}

/**
 * 单次严格读取返回的完整计划快照
 */
interface PlanSnapshot {
    planPath: string;
    sha256: string;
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
 * 计算计划正文的字节摘要
 * @param content 计划正文
 * @returns 十六进制 SHA-256
 */
function planSha256(content: string): string {
    return createHash("sha256").update(content).digest("hex");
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
 * 校验 Autoplan 恢复点位于当前项目且对应修订基线
 * @param rawRestorePath 待校验的恢复点路径
 * @param expectedSha256 修订基线中的原始计划摘要
 * @returns 规范恢复点路径
 */
function validateRestorePointPath(rawRestorePath: string, expectedSha256: string): string {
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
        || planSha256(restore.originalPlan) !== expectedSha256
    ) {
        throw new Error("PLAN: RESTORE_POINT_BASELINE_MISMATCH");
    }
    return restorePath;
}

/**
 * 校验完整计划修订使用的临时正文路径
 * @param rawPlanPath 待校验的临时计划路径
 * @returns 规范临时计划路径
 */
function validateStagedPlanPath(rawPlanPath: string): string {
    const planPath = resolve(rawPlanPath);
    const basePath = `${planPath}.base.json`;
    if (
        dirname(planPath) !== join(stateRoot(), "tmp")
        || !/^plan-revision-[1-9]\d*-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.md$/.test(basename(planPath))
        || !existsSync(planPath)
        || !existsSync(basePath)
    ) {
        throw new Error("PLAN: INVALID_STAGED_PLAN_PATH");
    }
    validateExistingPlanPath(readRevisionBase(basePath).planPath);
    return planPath;
}

/**
 * 校验计划基础正文写入目标是新建草稿或完整修订
 * @param rawPlanPath 待校验的临时计划路径
 * @returns 规范临时计划路径
 */
function validatePlanBaseTarget(rawPlanPath: string): string {
    const planPath = resolve(rawPlanPath);
    if (planPath.endsWith(".partial")) {
        const finalPath = planPath.slice(0, -".partial".length);
        if (
            dirname(finalPath) !== projectPlanDir(repositoryRoot())
            || !PLAN_FILE_PATTERN.test(basename(finalPath))
            || !existsSync(planPath)
            || existsSync(finalPath)
        ) {
            throw new Error("PLAN: INVALID_NEW_PLAN_DRAFT_PATH");
        }
        return planPath;
    }
    return validateStagedPlanPath(planPath);
}

/**
 * 在目标锁内保存计划修订的正文副本和基线摘要
 * @param rawPlanPath 当前计划路径
 * @param expectedSha256 选择快照的可选摘要
 * @returns 修订正文和基线记录路径
 */
function preparePlanRevision(
    rawPlanPath: string,
    expectedSha256?: string,
): PlanRevisionPaths {
    const planPath = validateExistingPlanPath(rawPlanPath);
    if (expectedSha256 !== undefined && !/^[a-f0-9]{64}$/.test(expectedSha256)) {
        throw new Error("PLAN: INVALID_EXPECTED_SHA256");
    }
    return withFileLock(planPath, "parax plan revision", () => {
        const current = read(planPath, "PLAN");
        assertPlanShape(current);
        if (expectedSha256 !== undefined && planSha256(current) !== expectedSha256) {
            throw new Error("STALE_PLAN_SELECTION: selected Plan changed before staging");
        }
        const token = `${process.pid}-${randomUUID()}`;
        const bodyPath = join(stateRoot(), "tmp", `plan-revision-${token}.md`);
        const basePath = `${bodyPath}.base.json`;
        const base: PlanRevisionBase = {
            planPath,
            sha256: planSha256(current),
        };
        try {
            writeFileAtomic(bodyPath, current);
            writeFileAtomic(basePath, `${JSON.stringify(base)}\n`);
        } catch (error) {
            rmSync(bodyPath, {force: true});
            rmSync(basePath, {force: true});
            throw error;
        }
        return {planPath, bodyPath, basePath};
    });
}

/**
 * 读取并严格校验计划修订基线
 * @param basePath 基线记录路径
 * @returns 计划路径和基线摘要
 */
function readRevisionBase(basePath: string): PlanRevisionBase {
    const content = read(basePath, "PLAN_BASE");
    let parsed: unknown;
    try {
        parsed = JSON.parse(content);
    } catch {
        throw new Error("INVALID_PLAN_BASE: expected canonical JSON");
    }
    if (
        typeof parsed !== "object"
        || parsed === null
        || Array.isArray(parsed)
        || Object.keys(parsed).join(",") !== "planPath,sha256"
    ) {
        throw new Error("INVALID_PLAN_BASE: expected only planPath and sha256");
    }
    const base = parsed as Partial<PlanRevisionBase>;
    if (
        typeof base.planPath !== "string"
        || typeof base.sha256 !== "string"
        || !/^[a-f0-9]{64}$/.test(base.sha256)
    ) {
        throw new Error("INVALID_PLAN_BASE: invalid planPath or sha256");
    }
    const validated: PlanRevisionBase = {
        planPath: resolve(base.planPath),
        sha256: base.sha256,
    };
    if (`${JSON.stringify(validated)}\n` !== content) {
        throw new Error("INVALID_PLAN_BASE: noncanonical bytes");
    }
    return validated;
}

/**
 * 在项目目录锁内分配并保留一个新计划路径
 * @returns 新计划的最终路径和暂存路径
 */
function prepareNewPlan(): NewPlanPaths {
    const root = repositoryRoot();
    const branch = gitOutput(["branch", "--show-current"], root);
    if (!branch) {
        throw new Error("PLAN: DETACHED_HEAD");
    }
    const user = slugify(gitOutput(["config", "user.name"], root) || "unknown");
    const branchKey = sanitizeBranch(branch);
    const planDir = projectPlanDir(root);
    const allocationLock = join(planDir, ".parax-plan-create");

    return withFileLock(allocationLock, "parax plan allocation", () => {
        const now = Date.now();
        for (let offset = 0; offset < NEW_PLAN_ALLOCATION_ATTEMPTS; offset++) {
            const stamp = planTimestamp(new Date(now + offset * 1_000));
            const planPath = join(planDir, `${user}-${branchKey}-plan-${stamp}.md`);
            const bodyPath = `${planPath}.partial`;
            if (existsSync(planPath) || existsSync(bodyPath)) {
                continue;
            }
            writeFileSync(bodyPath, "# Plan\n", {encoding: "utf8", flag: "wx"});
            return {planPath, bodyPath};
        }
        throw new Error("PLAN: NAME_ALLOCATION_EXHAUSTED");
    });
}

/**
 * 校验新计划的目录文件名和暂存路径
 * @param planPath 最终计划路径
 * @param bodyPath 暂存计划路径
 * @returns 规范化后的路径
 */
function validateNewPlanPaths(planPath: string, bodyPath: string): NewPlanPaths {
    const root = repositoryRoot();
    const canonicalPlan = resolve(planPath);
    const canonicalBody = resolve(bodyPath);
    if (
        dirname(canonicalPlan) !== projectPlanDir(root)
        || !PLAN_FILE_PATTERN.test(basename(canonicalPlan))
        || canonicalBody !== `${canonicalPlan}.partial`
    ) {
        throw new Error("PLAN: PUBLISH_STATE_INVALID");
    }
    return {planPath: canonicalPlan, bodyPath: canonicalBody};
}

/**
 * 在锁内校验并原子发布一个新计划
 * @param rawPlanPath 最终计划路径
 * @param rawBodyPath 暂存计划路径
 * @returns 已发布的规范计划路径
 */
function publishNewPlan(rawPlanPath: string, rawBodyPath: string): string {
    const {planPath, bodyPath} = validateNewPlanPaths(rawPlanPath, rawBodyPath);
    withFileLock(planPath, "parax plan publication", () => {
        if (existsSync(planPath)) {
            const persisted = read(planPath, "PLAN");
            assertPlanShape(persisted);
            if (!existsSync(bodyPath)) {
                return;
            }
            const staged = read(bodyPath, "PLAN_DRAFT");
            assertPlanShape(staged);
            if (staged !== persisted) {
                throw new Error("PLAN: PUBLISH_STATE_INVALID");
            }
            rmSync(bodyPath);
            return;
        }
        if (!existsSync(bodyPath)) {
            throw new Error("PLAN: PUBLISH_STATE_INVALID");
        }
        const staged = read(bodyPath, "PLAN_DRAFT");
        assertPlanShape(staged);
        writeFileAtomic(planPath, staged);
        assertPlanShape(read(planPath, "PLAN"));
        rmSync(bodyPath);
    });
    return planPath;
}

/**
 * 读取计划或区段文件
 * @param path 文件路径
 * @param label 错误标签
 * @returns 文件内容
 */
function read(path: string, label: string): string {
    try {
        return readFileSync(path, "utf8");
    } catch {
        throw new Error(`UNREADABLE_${label}: ${path}`);
    }
}

/**
 * 读取临时语义数据中的 JSON 值
 * @param path 临时数据路径
 * @param label 错误标签
 * @returns 已解析但尚未细化类型的值
 */
function readJson(path: string, label: string): unknown {
    try {
        return JSON.parse(read(path, label));
    } catch (error) {
        if ((error as Error).message.startsWith("UNREADABLE_")) {
            throw error;
        }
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
 * @returns 关联元数据、门禁和十个可选正文节点
 */
function readPlanBaseDraft(path: string): PlanBaseDraft {
    const root = closedObject(
        readJson(path, "PLAN_BASE_INPUT"),
        ["continues", "restorePoint", "gate", "sections", "independentReviewEvidence"],
        "PLAN_BASE_INPUT",
    );
    for (const field of ["continues", "restorePoint", "independentReviewEvidence"] as const) {
        if (root[field] !== null && typeof root[field] !== "string") {
            throw new Error(`INVALID_PLAN_BASE_INPUT: ${field} must be string or null`);
        }
    }
    let gate: PlanBaseDraft["gate"] = null;
    if (root["gate"] !== null) {
        const value = closedObject(root["gate"], ["type", "body"], "PLAN_BASE_INPUT_GATE");
        if (
            typeof value["type"] !== "string"
            || !PLAN_GATE_TYPES.some(([type]) => type === value["type"])
            || typeof value["body"] !== "string"
        ) {
            throw new Error("INVALID_PLAN_BASE_INPUT: gate has invalid fields");
        }
        gate = value as unknown as PlanBaseDraft["gate"];
    }
    const sectionFields = PLAN_BASE_SECTION_FIELDS.map(([field]) => field);
    const sections = closedObject(root["sections"], sectionFields, "PLAN_BASE_INPUT_SECTIONS");
    for (const field of sectionFields) {
        if (sections[field] !== null && typeof sections[field] !== "string") {
            throw new Error(`INVALID_PLAN_BASE_INPUT: sections.${field} must be string or null`);
        }
    }
    return {
        continues: root["continues"] as string | null,
        restorePoint: root["restorePoint"] as string | null,
        gate,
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
 * 在锁内读取并解析一个不可混用版本的规范计划
 * @param rawPlanPath 规范计划路径
 * @returns 固定字段顺序的计划快照
 */
function snapshotDurablePlan(rawPlanPath: string): PlanSnapshot {
    const planPath = validateExistingPlanPath(rawPlanPath);
    return withFileLock(planPath, "parax plan snapshot", () => {
        const body = read(planPath, "PLAN");
        assertPlanShape(body);
        const caseReport = extractCaseReport(body);
        if (caseReport !== null) {
            const problems = caseProblems(caseReport, body);
            if (problems.length > 0) {
                throw new Error(problems.join("\n"));
            }
        }
        return {
            planPath,
            sha256: planSha256(body),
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
        assertPlanShape(next);
        writeFileAtomic(planPath, next);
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
        assertPlanShape(next);
        writeFileAtomic(planPath, next);
    });
}

/**
 * 使用完整修订正文替换计划文件
 * @param planPath 计划文件路径
 * @param bodyPath 修订正文路径
 */
function replacePlan(planPath: string, bodyPath: string, basePath: string): void {
    const canonicalPlan = validateExistingPlanPath(planPath);
    const canonicalBody = validateStagedPlanPath(bodyPath);
    const canonicalBase = resolve(basePath);
    if (canonicalBase !== `${canonicalBody}.base.json`) {
        throw new Error("PLAN: REVISION_STATE_INVALID");
    }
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
            if (current === revised) {
                rmSync(canonicalBody, {force: true});
                rmSync(canonicalBase, {force: true});
                return;
            }
            if (!existsSync(canonicalBase)) {
                throw new Error("PLAN: REVISION_STATE_INVALID");
            }
            const base = readRevisionBase(canonicalBase);
            if (
                base.planPath !== canonicalPlan
                || base.sha256 !== planSha256(current)
            ) {
                throw new Error("STALE_PLAN_REVISION: selected Plan changed after staging");
            }
            writeFileAtomic(canonicalPlan, revised);
            rmSync(canonicalBody, {force: true});
            rmSync(canonicalBase, {force: true});
        });
    });
}

/**
 * 执行计划产物读取校验或替换命令
 * @returns 进程退出码
 */
function main(): number {
    const command = process.argv[2] ?? "";
    if (command === "new-prepare") {
        if (process.argv.length !== 3) {
            throw new Error("usage: parax-plan-artifact.ts new-prepare");
        }
        const prepared = prepareNewPlan();
        process.stdout.write(
            `PLAN_PUBLICATION_MODE=new\nPLAN_FILE=${prepared.planPath}\nPLAN_TEMP=${prepared.bodyPath}\n`,
        );
        return 0;
    }
    if (command === "new-publish") {
        if (process.argv.length !== 5) {
            throw new Error(
                "usage: parax-plan-artifact.ts new-publish <plan.md> <body.md>",
            );
        }
        const published = publishNewPlan(process.argv[3]!, process.argv[4]!);
        process.stdout.write(`PLAN_PUBLISHED=${published}\n`);
        return 0;
    }
    if (command === "revision-prepare") {
        if (process.argv.length !== 4 && process.argv.length !== 5) {
            throw new Error(
                "usage: parax-plan-artifact.ts revision-prepare <plan.md> [expected-sha256]",
            );
        }
        const prepared = preparePlanRevision(process.argv[3]!, process.argv[4]);
        process.stdout.write(
            `PLAN_PUBLICATION_MODE=revise\nPLAN_FILE=${prepared.planPath}\nPLAN_TEMP=${prepared.bodyPath}\nPLAN_BASE=${prepared.basePath}\n`,
        );
        return 0;
    }
    const planPath = process.argv[3] ?? "";
    if (planPath === "") {
        throw new Error(
            "usage: parax-plan-artifact.ts <new-prepare | new-publish <plan.md> <body.md> | revision-prepare <plan.md> [expected-sha256] | snapshot-durable|read|read-durable|check|check-durable|plan-base-read|case-read|design-read|failure-modes-read|implementation-tasks-read|decision-audit-read|design-proposal-read|design-direction-read|plan-base-replace-staged|restore-point-replace-staged|failure-modes-replace-staged|implementation-tasks-replace-staged|implementation-tasks-merge-staged|decision-audit-append-staged|case-replace|case-replace-staged|report-replace|report-replace-staged|design-proposal-replace|design-proposal-replace-staged|design-direction-replace|design-direction-replace-staged|mockups-render|mockups-replace|mockups-replace-staged|plan-replace> <plan.md> [body.md] [base-or-design-run-id]",
        );
    }
    if (command === "snapshot-durable" && process.argv.length === 4) {
        process.stdout.write(`${JSON.stringify(snapshotDurablePlan(planPath))}\n`);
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
        const baseline = readRevisionBase(`${target}.base.json`);
        const restorePoint = validateRestorePointPath(bodyPath, baseline.sha256);
        rewritePlan(target, (plan) => replacePlanRestorePoint(plan, restorePoint));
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
        const target = command === "plan-base-replace-staged"
            ? validatePlanBaseTarget(planPath)
            : validateStagedPlanPath(planPath);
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
        const basePath = process.argv[5] ?? "";
        if (bodyPath === "" || basePath === "" || process.argv.length !== 6) {
            throw new Error(
                "usage: parax-plan-artifact.ts plan-replace <plan.md> <body.md> <base.json>",
            );
        }
        replacePlan(planPath, bodyPath, basePath);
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
            assertPlanShape(next);
            writeFileAtomic(target, next);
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
