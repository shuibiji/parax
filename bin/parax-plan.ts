#!/usr/bin/env bun
/**
 * @fileoverview 校验并原子更新计划产物中的固定区段
 */

import {randomUUID} from "node:crypto";
import {
    readFileSync,
    rmSync,
} from "node:fs";
import {userInfo} from "node:os";
import {basename, dirname, join} from "node:path";
import {withFileLock, writeFileAtomic} from "../lib/file-write.ts";
import {
    parseDesignSystem,
    readDesignSystemInputFile,
    renderDesignSystemInput,
} from "../lib/design/design-system.ts";
import {readRestore} from "../lib/services/plan-restore.ts";
import {sanitizeBranch} from "../lib/git-repo.ts";
import {formatPlanRef, parsePlanRef, withProjectRead, withProjectWrite, type PlanRow} from "../lib/db";
import {assertAbsoluteStateRoot, deriveProjectIdentity, paraxStateRoot, slugify} from "../lib/config/settings.ts";
import {
    planRow, readPlanRow, readStoredPlan, storedSnapshot, storePlan,
    planGitOutput, projectSlug, repositoryRoot, revisionDirectory, snapshotDurablePlan, requireProjectPlanRef,
    type EngFailureMode,
    type FailureMode,
    PLAN_BASE_SECTION_FIELDS,
    rewritePlan, validatedFields, validateStagedPlanPath,
    type PlanBaseDraft,
    type PlanBaseUpdate,
    type PlanBaseUpdateField,
    parsePlan,
    extractPlanBase,
    extractProposedDesign,
    closedObject,
    decodeText,
    parseJsonText,
    readPlanFile,
    readImplementationTaskDrafts,
    readJson,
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
} from "../lib/services/plan.ts";

// 同一秒内分配计划编号的最大尝试次数
const PLAN_ALLOCATION_ATTEMPTS = 60;
/**
 * 正式计划引用和修订工作稿路径
 */
interface PlanRevisionPaths {
    planRef: string;
    revisionPath: string;
}

/**
 * 单次严格读取返回的完整计划快照
 */
type PlanSnapshot = {planPath: string; body: string} & ReturnType<typeof parsePlan>;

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
 * 从正式计划创建一份私有工作稿
 * @param rawPlanRef 正式计划引用
 */
function preparePlanRevision(rawPlanRef: string): PlanRevisionPaths {
    const planRef = requireProjectPlanRef(rawPlanRef);
    const current = readStoredPlan(paraxStateRoot(), planRef).body;
    const revisionPath = join(revisionDirectory(planRef), `${randomUUID()}.md`);
    writeFileAtomic(`${revisionPath}.original`, current, 0o600);
    writeFileAtomic(revisionPath, current, 0o600);
    return {planRef, revisionPath};
}

/**
 * 根据用户接受的语义内容发布正式计划
 * @param input 用户接受的闭合语义 JSON
 * @returns 本次发布的完整计划快照
 */
function publishPlan(input: string): PlanSnapshot {
    const draft = parseAcceptedPlanInput(parseJsonText(input, "PLAN_INPUT"));
    const initialBody = replacePlanBase("", draft);
    const initialFields = parsePlan(initialBody);
    const root = repositoryRoot();
    // 不在任何分支上时按 HEAD 处理
    const branch = planGitOutput(["branch", "--show-current"], root) || "HEAD";
    const user = loginName();
    const branchKey = sanitizeBranch(branch);
    assertAbsoluteStateRoot();
    const {slug, gitRemote} = deriveProjectIdentity();
    return withProjectWrite(paraxStateRoot(), slug, (db, projectId, actor) => {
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
        const fields = prior ? parsePlan(content) : initialFields;
        storePlan(db, projectId, actor, {
            key: available.value, branch, body: content, fields, supersedesId: prior?.id ?? null,
        });
        return {planPath: formatPlanRef(slug, available.value), body: content, ...fields};
    }, gitRemote);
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
 * 校验可选计划正文节点
 * @param value 待校验的正文值
 * @param field 错误中使用的字段名
 * @returns 缺席时返回 null，显式空串和含非空白字符的正文原样返回
 */
function parseNullablePlanSection(value: unknown, field: string): string | null {
    if (value === null) {
        return null;
    }
    if (typeof value !== "string" || (value !== "" && value.trim() === "")) {
        throw new Error(`INVALID_PLAN_INPUT: ${field} must be null, an empty string, or a string with non-whitespace content`);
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
 * 读取并解析修订工作稿快照
 * @param revisionPath 已校验的工作稿路径
 */
function snapshotPlan(revisionPath: string): PlanSnapshot {
    const body = readPlanFile(revisionPath, "PLAN");
    return {planPath: revisionPath, body, ...validatedFields(body)};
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
    return withProjectRead(paraxStateRoot(), slug, (db, projectId) => {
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
 * @returns 按 plan_key 排序的相关计划快照
 */
function relatedPlans(values: readonly string[]): PlanSnapshot[] {
    const patterns = relatedPlanPatterns(values);
    const slug = projectSlug();
    const plans = withProjectRead(paraxStateRoot(), slug, (db, id) => db.query<ReturnType<typeof planRow>, [string]>(`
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
 * 校验替换前后结构并在锁内原子写入区段
 * @param revisionPath 修订工作稿路径
 * @param bodyPath 区段文件路径
 * @param replace 区段替换函数
 */
function rewrite(
    revisionPath: string,
    bodyPath: string,
    replace: (plan: string, body: string) => string,
): void {
    const body = readPlanFile(bodyPath, "SECTION");
    rewritePlan(revisionPath, (plan) => replace(plan, body));
}

/**
 * 从受管输入替换修订中的批准设计稿
 * @param revisionPath 受管计划修订路径
 * @param inputPath 完整批准列表的 JSON 路径
 */
function replaceMockups(revisionPath: string, inputPath: string): void {
    const input = readJson(inputPath, "APPROVED_MOCKUPS_INPUT");
    rewritePlan(revisionPath, (plan) => replaceApprovedMockups(plan, input));
}

/**
 * 使用完整工作副本发布计划修订
 * @param rawPlanRef 正式计划引用
 * @param rawRevisionPath 修订工作副本路径
 */
function publishPlanRevision(rawPlanRef: string, rawRevisionPath: string): void {
    const planRef = requireProjectPlanRef(rawPlanRef);
    const revisionPath = validateStagedPlanPath(rawRevisionPath, planRef);
    withFileLock(revisionPath, "parax staged plan publication", () => {
        const originalPath = `${revisionPath}.original`;
        const revised = readPlanFile(revisionPath, "PLAN_REVISION");
        const fields = validatedFields(revised);
        const {slug, planKey} = parsePlanRef(planRef);
        readPlanRow(paraxStateRoot(), slug, planKey);
        withProjectWrite(paraxStateRoot(), slug, (db, projectId, user) => {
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
        rmSync(revisionPath, {force: true});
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
            : process.argv[3] || planGitOutput(["branch", "--show-current"], repositoryRoot()) || "HEAD";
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
            `PLAN_PUBLICATION_MODE=revise\nPLAN_FILE=${prepared.planRef}\nPLAN_TEMP=${prepared.revisionPath}\n`,
        );
        return 0;
    }
    // 按关键词查找相关的已发布计划
    if (command === "find-related") {
        const keywords = process.argv.slice(3);
        process.stdout.write(`${JSON.stringify({plans: relatedPlans(keywords)})}\n`);
        return 0;
    }
    const targetArg = process.argv[3];
    if (!targetArg) {
        throw new Error(
            "usage: parax-plan.ts <publish | find-related <keyword> [keyword...]"
            + " | read-published|prepare-revision <plan-ref> | publish-revision <plan-ref> <revision.md>"
            + " | read-revision|update-base <revision.md> | set-restore-point <revision.md> <restore-id>"
            + " | replace-base|replace-failure-modes|replace-eng-failure-modes|replace-tasks|replace-design-proposal|replace-mockups <revision.md> <input.json>"
            + " | replace-review-report|replace-design-direction <revision.md> <body.md>>",
        );
    }
    if (command === "read-published" || command === "publish-revision") {
        const planRef = targetArg;
        if (command === "read-published") {
            if (process.argv.length !== 4) {
                throw new Error("usage: parax-plan.ts read-published <plan-ref>");
            }
            process.stdout.write(`${JSON.stringify(snapshotDurablePlan(planRef))}\n`);
            return 0;
        }
        const revisionPath = process.argv[4];
        if (!revisionPath || process.argv.length !== 5) {
            throw new Error("usage: parax-plan.ts publish-revision <plan-ref> <revision.md>");
        }
        publishPlanRevision(planRef, revisionPath);
        process.stdout.write("PLAN_REVISION_PUBLISHED\n");
        return 0;
    }
    const revisionPath = targetArg;
    if (command === "read-revision" || command === "update-base") {
        if (process.argv.length !== 4) {
            throw new Error(`usage: parax-plan.ts ${command} <revision.md>`);
        }
        const target = validateStagedPlanPath(revisionPath);
        if (command === "read-revision") {
            process.stdout.write(`${JSON.stringify(snapshotPlan(target))}\n`);
            return 0;
        }
        const update = parsePlanBaseUpdate(
            parseJsonText(decodeText(await Bun.stdin.arrayBuffer(), "PLAN_BASE_UPDATE"), "PLAN_BASE_UPDATE"),
        );
        rewritePlan(target, (plan) => updatePlanBase(plan, update));
        process.stdout.write("PLAN_BASE_UPDATED\n");
        return 0;
    }
    // 设置修订工作副本关联的恢复点
    if (command === "set-restore-point") {
        const restoreId = process.argv[4];
        if (!restoreId || process.argv.length !== 5) {
            throw new Error("usage: parax-plan.ts set-restore-point <revision.md> <restore-id>");
        }
        const target = validateStagedPlanPath(revisionPath);
        rewritePlan(target, (plan) => {
            const restore = readRestore(paraxStateRoot(), projectSlug(), restoreId, basename(dirname(target)));
            if (restore.originalPlan !== plan) {
                throw new Error("PLAN: RESTORE_POINT_MISMATCH");
            }
            const restorePoint = restore.restorePath;
            return replacePlanRestorePoint(plan, restorePoint);
        });
        process.stdout.write("PLAN_RESTORE_POINT_SET\n");
        return 0;
    }
    const inputPath = process.argv[4];
    const structured = ["replace-base", "replace-failure-modes", "replace-eng-failure-modes", "replace-tasks"].includes(command);
    if (!inputPath || process.argv.length !== 5) {
        const json = structured || command === "replace-design-proposal" || command === "replace-mockups";
        throw new Error(`usage: parax-plan.ts ${command} <revision.md> ${json ? "<input.json>" : "<body.md>"}`);
    }
    // 更新修订工作副本中的结构化节点
    if (structured) {
        const target = validateStagedPlanPath(revisionPath);
        // 替换基础计划节点
        if (command === "replace-base") {
            const input = readPlanBaseDraft(inputPath);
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
            const rows = readFailureModeDrafts(inputPath);
            rewritePlan(target, (plan) => replaceFailureModes(plan, rows));
            process.stdout.write("FAILURE_MODES_REPLACED\n");
            return 0;
        }
        // 整节替换工程评审失败模式节点
        if (command === "replace-eng-failure-modes") {
            const rows = readEngFailureModeDrafts(inputPath);
            rewritePlan(target, (plan) => replaceEngFailureModes(plan, rows));
            process.stdout.write("ENG_FAILURE_MODES_REPLACED\n");
            return 0;
        }
        // 完整替换实施任务
        if (command === "replace-tasks") {
            const input = readImplementationTaskDrafts(inputPath);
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
        replaceMockups(validateStagedPlanPath(revisionPath), inputPath);
        process.stdout.write("APPROVED_MOCKUPS_REPLACED\n");
        return 0;
    }
    // 替换计划评审报告
    if (command === "replace-review-report") {
        rewrite(validateStagedPlanPath(revisionPath), inputPath, replaceReviewReport);
        process.stdout.write("REVIEW_REPORT_REPLACED\n");
        return 0;
    }
    // 替换设计方案节点
    if (command === "replace-design-proposal") {
        const target = validateStagedPlanPath(revisionPath);
        const input = readDesignSystemInputFile(inputPath, "DESIGN_PROPOSAL_INPUT");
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
            validateStagedPlanPath(revisionPath),
            inputPath,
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
