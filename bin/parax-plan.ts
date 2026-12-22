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
    rmSync,
} from "node:fs";
import {userInfo} from "node:os";
import {basename, dirname, join, resolve} from "node:path";
import {withFileLock, writeFileAtomic} from "../lib/atomic-file.ts";
import {
    parseDesignSystem,
    readDesignSystemInputFile,
    renderDesignSystemInput,
} from "../lib/design/design-system-artifact.ts";
import {readRestore} from "../lib/artifacts/plan-restore-artifact.ts";
import {formatPlanRef, parsePlanRef, type PlanRow} from "../lib/db";
import {paraxStateRoot} from "../lib/config/settings.ts";
import {
    planRow, projectPlanRef, readPlanning, readPlanRow, readStoredPlan, storedSnapshot, storePlan, writePlanning,
    type EngFailureMode,
    type FailureMode,
    type ImplementationTaskDraft,
    PLAN_BASE_SECTION_FIELDS,
    PLAN_FILE_PATTERN,
    type PlanBaseDraft,
    type PlanBaseUpdate,
    type PlanBaseUpdateField,
    parsePlanArtifact,
    extractPlanBase,
    extractProposedDesign,
    isImplementationEffort,
    replaceApprovedDesignDirection,
    replaceApprovedMockups,
    replaceEngFailureModes,
    replaceFailureModes,
    replaceImplementationTasks,
    replacePlanBase,
    replacePlanRestorePoint,
    replaceProposedDesign,
    replaceReviewReport,
    updatePlanBase,
} from "../lib/artifacts/plan-artifact.ts";
import {assertAbsoluteStateRoot, deriveSlug, sanitizeBranch, slugify} from "./parax-slug.ts";

// 同一秒内分配计划编号的最大尝试次数
const PLAN_ALLOCATION_ATTEMPTS = 60;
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
type PlanSnapshot = {planPath: string; body: string} & ReturnType<typeof parsePlanArtifact>;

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
 * 读取当前仓库最上层目录
 * @returns 仓库最上层目录的规范路径
 */
function repositoryRoot(): string {
    const root = gitOutput(["rev-parse", "--show-toplevel"], process.cwd());
    if (!root) {
        throw new Error("PLAN: NOT_GIT_REPOSITORY");
    }
    return resolve(root);
}

/**
 * 生成计划编号使用的本地时间戳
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
 * 获取当前规划项目代号
 */
function projectSlug(): string {
    assertAbsoluteStateRoot();
    return deriveSlug(process.cwd(), false);
}

/**
 * 读取计划编号使用的系统登录名
 * @returns 清理后的登录名，取不到时为 unknown
 */
function loginName(): string {
    try {
        return slugify(userInfo().username);
    } catch {
        return "unknown";
    }
}

/**
 * 核对正式引用所属的当前项目
 * @param rawPlanPath 待选方案引用
 */
export function validateExistingPlanPath(rawPlanPath: string): string {
    repositoryRoot();
    const slug = projectSlug();
    if (!projectPlanRef(rawPlanPath, slug)) {
        throw new Error("PLAN: INVALID_PLAN_PATH");
    }
    return rawPlanPath;
}

/**
 * 按项目和源计划定位该计划的工作稿目录
 * @param planPath 正式计划路径
 */
function revisionDirectory(planPath: string): string {
    return join(paraxStateRoot(), "tmp", "plan-revisions", basename(dirname(planPath)), basename(planPath));
}

/**
 * 核对工作稿所属的正式计划和文件名
 * @param stagedPath 工作稿的绝对路径
 * @param planPath 已校验的正式计划路径
 */
export function isPlanRevisionFor(stagedPath: string, planPath: string): boolean {
    return dirname(stagedPath) === revisionDirectory(planPath)
        && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.md$/.test(basename(stagedPath))
        && existsSync(stagedPath);
}

/**
 * 校验工作稿属于当前项目及指定的源计划
 * @param rawPath 工作稿路径
 * @param source 已选中的正式计划路径
 */
function validateStagedPlanPath(rawPath: string, source?: string): string {
    const path = resolve(rawPath);
    const name = basename(dirname(path));
    if (!PLAN_FILE_PATTERN.test(name) || !isPlanRevisionFor(path, source ?? formatPlanRef(projectSlug(), name))) {
        throw new Error("PLAN: INVALID_STAGED_PLAN_PATH");
    }
    return path;
}

/**
 * 从正式计划创建一份私有工作稿
 * @param rawPlanPath 当前计划路径
 */
function preparePlanRevision(rawPlanPath: string): PlanRevisionPaths {
    const planPath = validateExistingPlanPath(rawPlanPath);
    const current = readStoredPlan(paraxStateRoot(), planPath).body;
    const bodyPath = join(revisionDirectory(planPath), `${randomUUID()}.md`);
    writeFileAtomic(`${bodyPath}.original`, current, 0o600);
    writeFileAtomic(bodyPath, current, 0o600);
    return {planPath, bodyPath};
}



/**
 * 根据用户接受的语义内容发布正式计划
 * @param input 用户接受的闭合语义 JSON
 * @returns 本次发布的完整计划快照
 */
function publishPlan(input: string): PlanSnapshot {
    const draft = parseAcceptedPlanInput(parseJsonText(input, "PLAN_INPUT"));
    const initialBody = replacePlanBase("", draft);
    const initialFields = parsePlanArtifact(initialBody);
    const root = repositoryRoot();
    // 不在任何分支上时按 HEAD 处理
    const branch = gitOutput(["branch", "--show-current"], root) || "HEAD";
    const user = loginName();
    const branchKey = sanitizeBranch(branch);
    const slug = projectSlug();
    return writePlanning(paraxStateRoot(), slug, (db, projectId, actor) => {
        const prior = db.query<ReturnType<typeof planRow>, [string, string]>(`
            SELECT p.*, prior.plan_key AS prior FROM parax_plans p
            LEFT JOIN parax_plans prior ON prior.id = p.supersedes_id AND prior.project_id = p.project_id
            WHERE p.project_id = ? AND p.branch = ?
            ORDER BY substr(p.plan_key, -18) DESC, p.plan_key DESC LIMIT 1`).get(projectId, branch);
        if (prior) {
            storedSnapshot(slug, prior);
        }
        const supersedes = prior?.plan_key ?? null;
        const content = prior ? replacePlanBase("", {...draft, supersedes}) : initialBody;
        const now = Date.now();
        const keys = Array.from({length: PLAN_ALLOCATION_ATTEMPTS}, (_, offset) =>
            `${user}--${branchKey}-plan-${planTimestamp(new Date(now + offset * 1_000))}.md`);
        const available = db.query<{value: string}, string[]>(`SELECT value FROM json_each(?)
            WHERE value NOT IN (SELECT plan_key FROM parax_plans WHERE project_id = ?)
            ORDER BY key LIMIT 1`).get(JSON.stringify(keys), projectId);
        if (!available) {
            throw new Error("PLAN: NAME_ALLOCATION_EXHAUSTED");
        }
        const fields = prior ? parsePlanArtifact(content) : initialFields;
        storePlan(db, projectId, actor, {
            key: available.value, branch, body: content, fields, supersedesId: prior?.id ?? null,
        });
        return {planPath: formatPlanRef(slug, available.value), body: content, ...fields};
    });
}

/**
 * 读取计划或区段文件
 * @param path 文件路径
 * @param label 错误标签
 * @param nonFileError 路径指向非常规文件时的错误
 * @returns 文件内容
 */
function read(path: string, label: string, nonFileError = `INVALID_${label}: expected a regular file`): string {
    const stats = lstatSync(path, {throwIfNoEntry: false});
    if (!stats) {
        throw new Error(`UNREADABLE_${label}: ${path}`);
    }
    if (!stats.isFile()) {
        throw new Error(nonFileError);
    }
    return decodeText(readFileSync(path), label);
}

/**
 * 解码 UTF-8 输入并检查换行
 * @param bytes 文件或标准输入的字节
 * @param label 错误标签
 */
function decodeText(bytes: Uint8Array | ArrayBuffer, label: string): string {
    let content: string;
    try {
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
 * 解析 JSON 文本
 * @param content JSON 文本
 * @param label 错误标签
 * @returns 已解析但尚未细化类型的值
 */
function parseJsonText(content: string, label: string): unknown {
    try {
        return JSON.parse(content);
    } catch {
        throw new Error(`INVALID_${label}: expected JSON`);
    }
}

/**
 * 读取临时语义数据中的 JSON 值
 * @param path 临时数据路径
 * @param label 错误标签
 * @returns 已解析但尚未细化类型的值
 */
function readJson(path: string, label: string): unknown {
    return parseJsonText(read(path, label), label);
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
 * @returns 失败模式记录，可以为空
 */
function readFailureModeDrafts(path: string): FailureMode[] {
    const value = readJson(path, "FAILURE_MODES_INPUT");
    if (!Array.isArray(value)) {
        throw new Error("INVALID_FAILURE_MODES_INPUT: expected array");
    }
    const fields = [
        "codePath", "failure", "rescued", "rescueAction", "userSees", "test", "logged",
    ];
    return value.map((entry, index) => {
        const row = closedObject(entry, fields, "FAILURE_MODES_INPUT");
        if (fields.some((field) => typeof row[field] !== "string")) {
            throw new Error(`INVALID_FAILURE_MODES_INPUT: row ${index + 1} requires string fields`);
        }
        for (const field of ["rescued", "logged"] as const) {
            if (!/^(yes|no|partial)$/.test(row[field] as string)) {
                throw new Error(
                    `INVALID_FAILURE_MODES_INPUT: row ${index + 1} has invalid ${field} value`,
                );
            }
        }
        return row as unknown as FailureMode;
    });
}

/**
 * 解析工程评审失败模式的结构化临时数据
 * @param path 临时数据路径
 * @returns 工程评审失败模式记录，可以为空
 */
function readEngFailureModeDrafts(path: string): EngFailureMode[] {
    const value = readJson(path, "ENG_FAILURE_MODES_INPUT");
    if (!Array.isArray(value)) {
        throw new Error("INVALID_ENG_FAILURE_MODES_INPUT: expected array");
    }
    const fields = ["codePath", "failure", "test", "errorHandling", "userSees"];
    return value.map((entry, index) => {
        const row = closedObject(entry, fields, "ENG_FAILURE_MODES_INPUT");
        if (fields.some((field) => typeof row[field] !== "string")) {
            throw new Error(`INVALID_ENG_FAILURE_MODES_INPUT: row ${index + 1} requires string fields`);
        }
        for (const [field, allowed] of [
            ["test", /^(yes|no)$/],
            ["errorHandling", /^(yes|no)$/],
            ["userSees", /^(clear|silent)$/],
        ] as const) {
            if (!allowed.test(row[field] as string)) {
                throw new Error(
                    `INVALID_ENG_FAILURE_MODES_INPUT: row ${index + 1} has invalid ${field} value`,
                );
            }
        }
        return row as unknown as EngFailureMode;
    });
}

/**
 * 解析实施任务的结构化临时数据
 * @param path 临时数据路径
 * @returns 实施任务和空任务说明
 */
export function readImplementationTaskDrafts(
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
    const fields = [
        "checked", "priority", "component", "title", "surfacedBy",
        "effortHuman", "effortCc", "files", "verify",
    ];
    const tasks = root["tasks"].map((entry, index) => {
        const row = closedObject(entry, fields, "IMPLEMENTATION_TASKS_INPUT");
        if (
            typeof row["checked"] !== "boolean"
            || typeof row["priority"] !== "string"
            || !/^(P1|P2|P3)$/.test(row["priority"])
            || typeof row["component"] !== "string"
            || typeof row["title"] !== "string"
            || typeof row["surfacedBy"] !== "string"
            || !isImplementationEffort(row["effortHuman"])
            || !isImplementationEffort(row["effortCc"])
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
 * 校验可选计划正文节点
 * @param value 待校验的正文值
 * @param field 错误中使用的字段名
 * @returns 空值或经过校验的非空正文
 */
function parseNullablePlanSection(value: unknown, field: string): string | null {
    if (value === null) {
        return null;
    }
    if (typeof value !== "string" || (value !== "" && value.trim() === "")) {
        throw new Error(`INVALID_PLAN_INPUT: ${field} must be a non-empty string or null`);
    }
    return value;
}

/**
 * 解析计划基础正文的结构化语义
 * @param value 待校验的语义值
 * @returns 关联元数据、独立复核证据和十四个可选正文节点
 */
function parsePlanBaseDraft(value: unknown): Omit<PlanBaseDraft, "title" | "reviewerConcerns"> {
    const root = closedObject(
        value,
        ["supersedes", "restorePoint", "sections", "independentReviewEvidence"],
        "PLAN_INPUT",
    );
    for (const field of ["supersedes", "restorePoint"]) {
        if (root[field] !== null && typeof root[field] !== "string") {
            throw new Error(`INVALID_PLAN_INPUT: ${field} must be string or null`);
        }
    }
    const sectionFields = PLAN_BASE_SECTION_FIELDS.map(([field]) => field);
    const sections = closedObject(root["sections"], sectionFields, "PLAN_INPUT_SECTIONS");
    const parsedSections = Object.fromEntries(
        sectionFields.map((field) => [
            field,
            parseNullablePlanSection(sections[field], `sections.${field}`),
        ]),
    ) as PlanBaseDraft["sections"];
    return {
        supersedes: root["supersedes"] as string | null,
        restorePoint: root["restorePoint"] as string | null,
        sections: parsedSections,
        independentReviewEvidence: parseNullablePlanSection(
            root["independentReviewEvidence"],
            "independentReviewEvidence",
        ),
    };
}

/**
 * 解析现有计划的局部基础正文变更
 * @param value 待校验的局部语义值
 * @returns 至少包含一个非空正文的基础字段变更
 */
function parsePlanBaseUpdate(value: unknown): PlanBaseUpdate {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("INVALID_PLAN_BASE_UPDATE: expected object");
    }
    const fields: PlanBaseUpdateField[] = [
        ...PLAN_BASE_SECTION_FIELDS.map(([field]) => field),
        "independentReviewEvidence",
        "reviewerConcerns",
    ];
    const record = value as Record<string, unknown>;
    const actual = Object.keys(record);
    if (actual.length === 0) {
        throw new Error("INVALID_PLAN_BASE_UPDATE: requires at least one field");
    }
    if (actual.some((field) => !fields.includes(field as PlanBaseUpdateField))) {
        throw new Error(`INVALID_PLAN_BASE_UPDATE: expected only ${fields.join(", ")}`);
    }
    for (const field of actual) {
        if (typeof record[field] !== "string" || record[field].trim() === "") {
            throw new Error(`INVALID_PLAN_BASE_UPDATE: ${field} must be a non-empty string`);
        }
    }
    return record as PlanBaseUpdate;
}

/**
 * 解析用户接受的新计划语义
 * @param value 待校验的扁平语义值
 * @returns 不含发布元数据的计划基础正文
 */
function parseAcceptedPlanInput(value: unknown): PlanBaseDraft {
    const sectionFields = PLAN_BASE_SECTION_FIELDS.map(([field]) => field);
    const fields = ["title", ...sectionFields, "independentReviewEvidence", "reviewerConcerns"];
    const root = closedObject(value, fields, "PLAN_INPUT");
    if (typeof root["title"] !== "string") {
        throw new Error("INVALID_PLAN_INPUT: title must be a string");
    }
    const sections = Object.fromEntries(
        sectionFields.map((field) => [
            field,
            parseNullablePlanSection(root[field], field),
        ]),
    ) as PlanBaseDraft["sections"];
    return {
        title: root["title"],
        supersedes: null,
        restorePoint: null,
        sections,
        independentReviewEvidence: parseNullablePlanSection(
            root["independentReviewEvidence"],
            "independentReviewEvidence",
        ),
        reviewerConcerns: parseNullablePlanSection(root["reviewerConcerns"], "reviewerConcerns"),
    };
}

/**
 * 从文件读取计划基础正文语义
 * @param path 语义输入路径
 * @returns 关联元数据、独立复核证据和十四个可选正文节点
 */
function readPlanBaseDraft(path: string): ReturnType<typeof parsePlanBaseDraft> {
    return parsePlanBaseDraft(readJson(path, "PLAN_INPUT"));
}

/**
 * 校验计划正文并为命令错误标出产物类型
 * @param body 完整计划正文
 */
function validatedFields(body: string) {
    try {
        return parsePlanArtifact(body);
    } catch (error) {
        throw new Error((error as Error).message.split("\n").map((problem) => `INVALID_PLAN_ARTIFACT: ${problem}`).join("\n"));
    }
}

/**
 * 用已校验的正文生成计划快照
 * @param planPath 正式计划或工作稿路径
 * @param body 完整计划正文
 */
function planSnapshotFromBody(planPath: string, body: string): PlanSnapshot {
    const {
        planBase, failureModes, engFailureModes, implementationTasks, approvedMockups, proposedDesign, approvedDesignDirection,
    } = validatedFields(body);
    return {
        planPath, body, planBase, failureModes, engFailureModes, implementationTasks,
        approvedMockups, proposedDesign, approvedDesignDirection,
    };
}

/**
 * 读取并解析完整计划快照
 * @param planPath 已校验的计划路径
 */
function snapshotPlan(planPath: string): PlanSnapshot {
    return planSnapshotFromBody(planPath, read(planPath, "PLAN"));
}

/**
 * 读取并解析当前项目中的规范计划
 * @param rawPlanPath 规范计划路径
 * @returns 固定字段顺序的计划快照
 */
export function snapshotDurablePlan(rawPlanPath: string): PlanSnapshot {
    return readStoredPlan(paraxStateRoot(), validateExistingPlanPath(rawPlanPath));
}

/**
 * 校验关键词并生成忽略大小写的字面匹配规则
 * @param values 一至五个固定字符串关键词
 * @returns 匹配正文的关键词表达式
 */
function relatedPlanPatterns(values: readonly string[]): RegExp[] {
    if (
        values.length < 1
        || values.length > 5
        || values.some((keyword) => keyword.trim() === "" || keyword !== keyword.trim())
    ) {
        throw new Error("INVALID_RELATED_PLAN_KEYWORDS: expected 1-5 trimmed strings");
    }
    return values.map((value, index) => {
        const literal = RegExp.escape(value);
        const sameWord = new RegExp(`^${literal}$`, "iu");
        if (values.slice(0, index).some((prior) => sameWord.test(prior))) {
            throw new Error("INVALID_RELATED_PLAN_KEYWORDS: keywords must be unique");
        }
        return new RegExp(literal, "iu");
    });
}

/**
 * 按发布时间列出候选摘要，默认选择优先当前分支的最近修订
 * @param branch 默认选择时的分支名
 */
function candidates(branch?: string) {
    const slug = projectSlug();
    return readPlanning(paraxStateRoot(), slug, (db, projectId) => {
        const order = branch ? "(branch = ?) DESC, updated_at DESC, plan_key DESC LIMIT 1" : "substr(plan_key, -18) DESC, plan_key DESC";
        return db.query<Pick<PlanRow, "plan_key" | "problem_statement" | "title">, string[]>(`
            SELECT plan_key, title, problem_statement FROM parax_plans
            WHERE project_id = ? ORDER BY ${order}`)
            .all(projectId, ...branch ? [branch] : []).map((row) => ({planPath: formatPlanRef(slug, row.plan_key),
                planBase: {title: row.title, sections: {problemStatement: row.problem_statement}}}));
    }) ?? [];
}

/**
 * 严格解析后按固定字符串筛选相关计划
 * @param values 一至五个关键词参数
 * @returns 按文件名排序的相关计划快照
 */
function relatedPlans(values: readonly string[]): PlanSnapshot[] {
    const patterns = relatedPlanPatterns(values);
    const slug = projectSlug();
    const plans = readPlanning(paraxStateRoot(), slug, (db, id) => db.query<ReturnType<typeof planRow>, [string]>(`
        SELECT p.*, prior.plan_key AS prior FROM parax_plans p
        LEFT JOIN parax_plans prior ON prior.id = p.supersedes_id AND prior.project_id = p.project_id
        WHERE p.project_id = ? ORDER BY p.plan_key`).all(id)
        .map((row) => storedSnapshot(slug, row))) ?? [];
    return plans.filter(({planBase}) => {
        const fields = [planBase.title, ...Object.values(planBase.sections),
            planBase.independentReviewEvidence, planBase.reviewerConcerns];
        return fields.some((value) => value !== null && patterns.some((pattern) => pattern.test(value)));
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
        validatedFields(plan);
        const next = replace(plan);
        validatedFields(next);
        writeFileAtomic(planPath, next, lstatSync(planPath).mode & 0o777);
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
 * 从受管输入替换修订中的批准设计稿
 * @param planPath 受管计划修订路径
 * @param inputPath 完整批准列表的 JSON 路径
 */
function replaceMockups(planPath: string, inputPath: string): void {
    const input = readJson(inputPath, "APPROVED_MOCKUPS_INPUT");
    rewritePlan(planPath, (plan) => replaceApprovedMockups(plan, input));
}

/**
 * 使用完整工作副本发布计划修订
 * @param planPath 已发布计划路径
 * @param bodyPath 修订工作副本路径
 */
function publishPlanRevision(planPath: string, bodyPath: string): void {
    const canonicalPlan = validateExistingPlanPath(planPath);
    const canonicalBody = validateStagedPlanPath(bodyPath, canonicalPlan);
    withFileLock(canonicalBody, "parax staged plan publication", () => {
        const originalPath = `${canonicalBody}.original`;
        const revised = read(canonicalBody, "PLAN_REVISION");
        const fields = validatedFields(revised);
        const {slug, planKey} = parsePlanRef(canonicalPlan);
        readPlanRow(paraxStateRoot(), slug, planKey);
        writePlanning(paraxStateRoot(), slug, (db, projectId, user) => {
            const row = planRow(db, projectId, planKey);
            const current = storedSnapshot(slug, row);
            if (current.body === revised) {
                return;
            }
            if (current.body !== readFileSync(originalPath, "utf8")) {
                throw new Error("PLAN: STALE_REVISION");
            }
            const base = fields.planBase;
            if (base.title !== row.title || base.supersedes !== row.prior) {
                throw new Error("PLAN: BASE_METADATA_MISMATCH");
            }
            if (base.restorePoint !== row.restore_point_id && !db.query(`SELECT id FROM parax_plan_restores
                WHERE project_id = ? AND id = ? AND plan_id = ? AND original_plan = ?`)
                .get(projectId, base.restorePoint, row.id, current.body)) {
                throw new Error("PLAN: RESTORE_POINT_MISMATCH");
            }
            storePlan(db, projectId, user, {
                key: planKey, branch: row.branch, body: revised, fields, supersedesId: row.supersedes_id, id: row.id,
            });
        });
        rmSync(canonicalBody, {force: true});
        rmSync(originalPath, {force: true});
    });
}

/**
 * 执行计划产物读取校验或替换命令
 * @returns 进程退出码
 */
async function main(): Promise<number> {
    const command = process.argv[2] ?? "";
    // 列表只给摘要，默认选定后读完整快照
    if (command === "list" || command === "select-default") {
        const branch = command === "list" ? undefined
            : process.argv[3] || gitOutput(["branch", "--show-current"], repositoryRoot()) || "HEAD";
        const rows = candidates(branch);
        if (rows.length === 0) {
            console.log("NO_PLAN");
        } else if (command === "list") {
            for (const candidate of rows) {
                console.log(`PLAN_CANDIDATE=${candidate.planPath}`);
                console.log(JSON.stringify(candidate));
            }
        } else {
            const snapshot = snapshotDurablePlan(rows[0]!.planPath);
            console.log(`PLAN_SELECTED=${snapshot.planPath}`);
            console.log(JSON.stringify(snapshot));
        }
        return 0;
    }
    if (command === "publish") {
        if (process.argv.length !== 3) {
            throw new Error(
                "usage: parax-plan.ts publish",
            );
        }
        const snapshot = publishPlan(decodeText(await Bun.stdin.arrayBuffer(), "PLAN_INPUT"));
        process.stdout.write(
            `PLAN_PUBLISHED=${snapshot.planPath}\nPLAN_SNAPSHOT=${JSON.stringify(snapshot)}\n`,
        );
        return 0;
    }
    // 从已发布计划创建修订工作副本
    if (command === "prepare-revision") {
        if (process.argv.length !== 4) {
            throw new Error(
                "usage: parax-plan.ts prepare-revision <plan-ref>",
            );
        }
        const prepared = preparePlanRevision(process.argv[3]!);
        process.stdout.write(
            `PLAN_PUBLICATION_MODE=revise\nPLAN_FILE=${prepared.planPath}\nPLAN_TEMP=${prepared.bodyPath}\n`,
        );
        return 0;
    }
    // 按关键词查找相关的已发布计划
    if (command === "find-related") {
        const keywords = process.argv.slice(3);
        process.stdout.write(`${JSON.stringify({plans: relatedPlans(keywords)})}\n`);
        return 0;
    }
    const planPath = process.argv[3] ?? "";
    if (planPath === "") {
        throw new Error(
            "usage: parax-plan.ts <publish | find-related <keyword> [keyword...]"
            + " | read-published|read-revision|prepare-revision|publish-revision|set-restore-point|"
            + "update-base|replace-base|replace-failure-modes|replace-eng-failure-modes|replace-tasks|replace-review-report|"
            + "replace-design-proposal|replace-design-direction|replace-mockups> <plan-ref> [input-file]",
        );
    }
    // 读取并校验已发布计划
    if (command === "read-published" && process.argv.length === 4) {
        process.stdout.write(`${JSON.stringify(snapshotDurablePlan(planPath))}\n`);
        return 0;
    }
    // 读取并校验修订工作副本
    if (command === "read-revision" && process.argv.length === 4) {
        const revisionPath = validateStagedPlanPath(planPath);
        process.stdout.write(`${JSON.stringify(snapshotPlan(revisionPath))}\n`);
        return 0;
    }
    // 从标准输入局部更新修订工作副本的基础正文
    if (command === "update-base") {
        if (process.argv.length !== 4) {
            throw new Error(
                "usage: parax-plan.ts update-base <revision.md>",
            );
        }
        const target = validateStagedPlanPath(planPath);
        const update = parsePlanBaseUpdate(
            parseJsonText(decodeText(await Bun.stdin.arrayBuffer(), "PLAN_BASE_UPDATE"), "PLAN_BASE_UPDATE"),
        );
        rewritePlan(target, (plan) => updatePlanBase(plan, update));
        process.stdout.write("PLAN_BASE_UPDATED\n");
        return 0;
    }
    const bodyPath = process.argv[4] ?? "";
    // 设置修订工作副本关联的恢复点
    if (
        command === "set-restore-point"
        && bodyPath !== ""
        && process.argv.length === 5
    ) {
        const target = validateStagedPlanPath(planPath);
        rewritePlan(target, (plan) => {
            const restore = readRestore(paraxStateRoot(), projectSlug(), bodyPath, basename(dirname(target)));
            if (restore.originalPlan !== plan) {
                throw new Error("PLAN: RESTORE_POINT_MISMATCH");
            }
            const restorePoint = restore.restorePath;
            return replacePlanRestorePoint(plan, restorePoint);
        });
        process.stdout.write("PLAN_RESTORE_POINT_SET\n");
        return 0;
    }
    // 更新修订工作副本中的结构化节点
    if (
        (
            command === "replace-base"
            || command === "replace-failure-modes"
            || command === "replace-eng-failure-modes"
            || command === "replace-tasks"
        )
        && bodyPath !== ""
        && process.argv.length === 5
    ) {
        const target = validateStagedPlanPath(planPath);
        // 替换基础计划节点
        if (command === "replace-base") {
            const input = readPlanBaseDraft(bodyPath);
            rewritePlan(target, (plan) => {
                const {title, reviewerConcerns, supersedes, restorePoint} = extractPlanBase(plan);
                if (input.supersedes !== supersedes || input.restorePoint !== restorePoint) {
                    throw new Error("PLAN: BASE_METADATA_MISMATCH");
                }
                return replacePlanBase(plan, {...input, title, reviewerConcerns});
            });
            process.stdout.write("PLAN_BASE_REPLACED\n");
            return 0;
        }
        // 替换失败模式节点
        if (command === "replace-failure-modes") {
            const rows = readFailureModeDrafts(bodyPath);
            rewritePlan(target, (plan) => replaceFailureModes(plan, rows));
            process.stdout.write("FAILURE_MODES_REPLACED\n");
            return 0;
        }
        // 整节替换工程评审失败模式节点
        if (command === "replace-eng-failure-modes") {
            const rows = readEngFailureModeDrafts(bodyPath);
            rewritePlan(target, (plan) => replaceEngFailureModes(plan, rows));
            process.stdout.write("ENG_FAILURE_MODES_REPLACED\n");
            return 0;
        }
        // 完整替换实施任务
        if (command === "replace-tasks") {
            const input = readImplementationTaskDrafts(bodyPath);
            rewritePlan(
                target,
                (plan) => replaceImplementationTasks(plan, input.tasks, input.placeholder),
            );
            process.stdout.write("IMPLEMENTATION_TASKS_REPLACED\n");
            return 0;
        }
    }
    // 替换已批准原型节点
    if (command === "replace-mockups") {
        if (bodyPath === "" || process.argv.length !== 5) {
            throw new Error(
                "usage: parax-plan.ts replace-mockups <revision.md> <input.json>",
            );
        }
        replaceMockups(validateStagedPlanPath(planPath), bodyPath);
        process.stdout.write("APPROVED_MOCKUPS_REPLACED\n");
        return 0;
    }
    // 将修订工作副本发布回正式计划
    if (command === "publish-revision") {
        if (bodyPath === "" || process.argv.length !== 5) {
            throw new Error(
                "usage: parax-plan.ts publish-revision <plan-ref> <revision.md>",
            );
        }
        publishPlanRevision(planPath, bodyPath);
        process.stdout.write("PLAN_REVISION_PUBLISHED\n");
        return 0;
    }
    if (bodyPath === "" || process.argv.length !== 5) {
        throw new Error(
            `usage: parax-plan.ts ${command} <revision.md> ${command === "replace-design-proposal" ? "<input.json>" : "<body.md>"}`,
        );
    }
    // 替换计划评审报告
    if (command === "replace-review-report") {
        rewrite(validateStagedPlanPath(planPath), bodyPath, replaceReviewReport);
        process.stdout.write("REVIEW_REPORT_REPLACED\n");
        return 0;
    }
    // 替换设计方案节点
    if (command === "replace-design-proposal") {
        const target = validateStagedPlanPath(planPath);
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
    // 替换已批准设计方向节点
    if (command === "replace-design-direction") {
        rewrite(
            validateStagedPlanPath(planPath),
            bodyPath,
            replaceApprovedDesignDirection,
        );
        process.stdout.write("DESIGN_DIRECTION_REPLACED\n");
        return 0;
    }
    throw new Error(`unknown command: ${command}`);
}

if (import.meta.main) {
    try {
        process.exitCode = await main();
    } catch (error) {
        process.stderr.write(`${(error as Error).message}\n`);
        process.exitCode = 2;
    }
}
