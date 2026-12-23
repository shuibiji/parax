#!/usr/bin/env bun
/**
 * @fileoverview 校验并读写项目评审记录
 */

import {randomUUID} from "node:crypto";
import {
    lstatSync,
    mkdirSync,
    readFileSync,
} from "node:fs";
import {basename, join, resolve} from "node:path";
import {isDeepStrictEqual} from "node:util";

import {AGENT_NAMES, type AgentName} from "../lib/agents/driver";
import {writeFileAtomic} from "../lib/atomic-file.ts";
import type {Database} from "bun:sqlite";
import {newId, paraxDbPath, type ReviewRow} from "../lib/db";
import {readPlanCase} from "../lib/artifacts/case-artifact.ts";
import {insertPlanningRows, readPlanning, readPlanRow, storedSnapshot, writePlanning} from "../lib/artifacts/plan-artifact.ts";
import {PARAX_ENV, assertAbsoluteStateRoot, deriveSlug, getConfigValue, paraxStateRoot} from "../lib/config/settings.ts";
import {gitOutput} from "../lib/git.ts";
import {validateExistingPlanPath} from "./parax-plan.ts";

export {readPlanCase};

interface ReviewContract {
    required: readonly string[];
    optional?: readonly string[];
    statuses: readonly string[];
}

// 所有持久化台账记录共享的固定字段
const COMMON_REVIEW_FIELDS = ["type", "ts", "status", "commit"] as const;
// 仅由写入器生成且禁止调用方传入的字段
const WRITER_OWNED_FIELDS = ["ts", "commit"] as const;
// 规范计划文件名
const PLAN_BASENAME = /^.+-plan-\d{8}-\d{6}\.md$/;
// 规范 UTC 时间
const ISO_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d{1,9})?Z$/;
// 第四版通用唯一标识格式
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// 外审来源和可选身份字段
const VOICE_FIELDS = ["host", "agent"] as const;
const SINGLE_SOURCES = ["subagent-only", ...AGENT_NAMES.map((name) => `${name}-only`)];
const DUAL_SOURCES = AGENT_NAMES.map((name) => `${name}+subagent`);
const REVIEW_SOURCES = [...DUAL_SOURCES, ...SINGLE_SOURCES, "unavailable"];

/**
 * 判断来源是否同时包含外审和本宿主子代理
 * @param source 台账来源
 */
function isDualSource(source: unknown): boolean {
    return typeof source === "string" && DUAL_SOURCES.includes(source);
}

// 各类评审记录的字段和状态闭集
const REVIEW_CONTRACTS: Record<string, ReviewContract> = {
    "plan-review": {
        required: [
            "plan", "unresolved", "critical_gaps", "issues_found", "mode",
            "scope_proposed", "scope_accepted", "scope_deferred",
        ],
        optional: ["via"],
        statuses: ["clean", "issues_open"],
    },
    "plan-design-review": {
        required: ["plan", "initial_score", "overall_score", "unresolved", "decisions_made"],
        statuses: ["clean", "issues_open"],
    },
    "design-outside-voices": {
        required: ["source"],
        optional: ["plan", ...VOICE_FIELDS],
        statuses: ["clean", "issues_found"],
    },
    "plan-eng-review": {
        required: [
            "plan", "unresolved", "issues_found", "critical_gaps", "mode",
        ],
        optional: ["via"],
        statuses: ["clean", "issues_open"],
    },
    "plan-case-review": {
        required: ["plan", "unresolved", "issues_found"],
        optional: ["via"],
        statuses: ["clean", "issues_found"],
    },
    "autoplan-voices": {
        required: [
            "source", "phase", "via", "consensus_confirmed", "consensus_disagree",
        ],
        optional: VOICE_FIELDS,
        statuses: ["clean", "issues_found"],
    },
    "outside-voice": {
        required: ["source", "phase", "consensus_confirmed", "consensus_disagree"],
        optional: ["plan", "findings", ...VOICE_FIELDS],
        statuses: ["clean", "issues_found"],
    },
    "adversarial-review": {
        required: ["source", "consensus_confirmed", "consensus_disagree", "gate"],
        optional: VOICE_FIELDS,
        statuses: ["clean", "issues_found"],
    },
    "codex-review": {
        required: ["gate", "findings", "findings_fixed"],
        optional: VOICE_FIELDS,
        statuses: ["clean", "issues_found"],
    },
    "design-review-lite": {
        required: [
            "frontend_files", "findings", "mechanical_issues", "unresolved_visual_recommendations",
        ],
        statuses: ["clean", "issues_found"],
    },
    review: {
        required: [
            "plan", "issues_found", "critical", "informational", "quality_score",
        ],
        optional: [
            "checklists", "findings", "cases",
            "qa_run_id", "qa_result", "qa_current", "via",
        ],
        statuses: ["clean", "issues_found"],
    },
    qa: {
        required: ["owner", "run_id", "qa_result", "unverified", "current"],
        optional: ["plan"],
        statuses: ["clean", "issues", "unverified"],
    },
    ship: {
        required: [
            "plan", "version", "coverage_pct", "plan_items_total", "plan_items_done",
            "verification_result", "qa_run_id", "qa_result", "qa_unverified",
        ],
        statuses: ["shipped"],
    },
};

// Autoplan 批量发布仍使用自己的设计评审字段
const AUTOPLAN_DESIGN_REVIEW_CONTRACT: ReviewContract = {
    required: ["plan", "unresolved", "issues_found", "visual_status"],
    optional: ["via"],
    statuses: ["clean", "issues_found"],
};

// 必须保存为非负整数的计数字段
const COUNT_FIELDS = new Set([
    "unresolved",
    "decisions_made",
    "issues_found",
    "critical_gaps",
    "scope_proposed",
    "scope_accepted",
    "scope_deferred",
    "consensus_confirmed",
    "consensus_disagree",
    "findings_fixed",
    "frontend_files",
    "mechanical_issues",
    "unresolved_visual_recommendations",
    "critical",
    "informational",
    "unverified",
    "qa_unverified",
]);

/**
 * 判断未知值是否为普通对象
 * @param value 待检查值
 * @returns 是否为普通对象
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 校验并规范台账时间
 * @param value 待检查时间
 * @returns 规范时间或空值
 */
function normalizeTimestamp(value: unknown): string | null {
    if (typeof value !== "string") {
        return null;
    }
    const match = ISO_TIMESTAMP.exec(value);
    if (!match) {
        return null;
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
        return null;
    }
    const normalized = parsed.toISOString();
    return normalized.slice(0, 19) === `${match[1]}T${match[2]}`
        ? normalized
        : null;
}

/**
 * 读取当前提交作为权威台账绑定
 * @returns 当前短提交编号或空值
 */
function currentCommit(): string {
    const commit = gitOutput(["rev-parse", "--short", "HEAD"]) ?? "";
    return /^[a-f0-9]{7,40}$/.test(commit) ? commit : "";
}

/**
 * 读取经过清理的当前分支名
 * @returns 当前分支名
 */
function currentBranch(): string {
    const name = gitOutput(["branch", "--show-current"]);
    if (!name) {
        throw new Error("cannot resolve current branch for review ledger");
    }
    return name;
}

/**
 * 返回当前仓库最上层目录
 * @returns 仓库最上层目录，非仓库目录返回空值
 */
function repositoryRoot(): string | undefined {
    const root = gitOutput(["rev-parse", "--show-toplevel"]);
    return root === null ? undefined : resolve(root);
}

/**
 * 读取评审台账机制使用的 UTF-8 文本文件
 * @param path 文件路径
 * @param label 错误标签
 * @returns 解码后的文本
 */
function readReviewText(path: string, label: string): string {
    let stats;
    try {
        stats = lstatSync(path);
    } catch {
        throw new Error(`${label} is unreadable: ${path}`);
    }
    if (!stats.isFile()) {
        throw new Error(`${label} must be a regular file: ${path}`);
    }
    let bytes: Buffer;
    try {
        bytes = readFileSync(path);
    } catch {
        throw new Error(`${label} is unreadable: ${path}`);
    }
    let text: string;
    try {
        text = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`${label} must be valid UTF-8: ${path}`);
    }
    return text;
}

/**
 * 校验评审记录的计划归属
 * @param record 评审记录
 * @returns 校验错误或空值
 */
function reviewPlanError(record: Record<string, unknown>): string {
    const type = record["type"];
    const hasPlan = Object.hasOwn(record, "plan");
    const plan = record["plan"];
    const validPlan = typeof plan === "string"
        && PLAN_BASENAME.test(plan)
        && basename(plan) === plan;

    if (
        type === "plan-review"
        || type === "plan-design-review"
        || type === "plan-eng-review"
        || type === "plan-case-review"
    ) {
        return validPlan
            ? ""
            : "planning review record requires a valid plan basename in canonical *-plan-YYYYMMDD-HHMMSS.md format";
    }
    if (type === "outside-voice") {
        return validPlan
            ? ""
            : `${record["phase"]} outside-voice record requires a valid plan basename`;
    }
    if (type === "review" || type === "ship") {
        return plan === "none" || validPlan
            ? ""
            : `${type} record requires a canonical plan basename or none`;
    }
    if (type === "qa" || type === "design-outside-voices") {
        return !hasPlan || validPlan
            ? ""
            : `plan-bound ${type} record requires a canonical plan basename`;
    }
    if (type === "design-review-lite" && hasPlan) {
        return "design-review-lite record must not carry a plan";
    }
    return "";
}

/**
 * 判断记录是否绑定具名计划
 * @param record 待检查记录
 * @returns 是否绑定计划
 */
function isPlanBound(record: unknown): boolean {
    if (typeof record !== "object" || record === null || Array.isArray(record)) {
        return false;
    }
    const plan = (record as Record<string, unknown>)["plan"];
    return typeof plan === "string" && plan !== "" && plan !== "none";
}

/**
 * 评审写入后返回的严格状态
 */
interface ReviewWriteResult {
    ledgerPath: string;
    records: Record<string, unknown>[];
}

/**
 * 读取常规评审记录，指标独立于评审台账
 * @param db 当前连接
 * @param projectId 项目主键
 * @param branch 限定分支
 */
function reviewRows(db: Database, projectId: string, branch?: string) {
    return db.query<Pick<ReviewRow, "branch" | "plan_id" | "details_json">, string[]>(`
        SELECT r.branch, r.plan_id, r.details_json FROM parax_reviews r
        LEFT JOIN parax_plans p ON p.id = r.plan_id AND p.project_id = r.project_id
        WHERE r.project_id = ? AND r.kind <> 'spec-review' ${branch ? "AND r.branch = ?" : ""}
        AND (r.plan_id IS NULL OR p.id IS NOT NULL)
        ORDER BY r.rowid`).all(projectId, ...branch ? [branch] : []).map((row) => {
        let value: unknown;
        try {
            value = JSON.parse(row.details_json);
        } catch {
            throw new Error("review ledger has invalid JSON");
        }
        return {branch: row.branch, planId: row.plan_id, record: validateCompleteReviewRecord(value, "review ledger")};
    });
}

/**
 * 统计具名分支的常规评审数
 * @param slug 项目代号
 * @param branch 当前分支
 */
export function countBranchReviews(slug: string, branch: string): number {
    if (!branch) {
        return 0;
    }
    return readPlanning(paraxStateRoot(), slug, (db, id) => db.query<{total: number}, string[]>(`
        SELECT count(*) AS total FROM parax_reviews r LEFT JOIN parax_plans p ON p.id = r.plan_id AND p.project_id = r.project_id
        WHERE r.project_id = ? AND r.branch = ? AND r.kind <> 'spec-review'
        AND (r.plan_id IS NULL OR p.id IS NOT NULL)`).get(id, branch)!.total) ?? 0;
}

/**
 * 读取项目所有分支的常规评审
 * @param slug 项目代号
 */
export function readAllProjectReviewRecords(slug?: string): Record<string, unknown>[] {
    assertAbsoluteStateRoot();
    return readPlanning(paraxStateRoot(), slug ?? deriveSlug(process.cwd(), false), (db, id) =>
        reviewRows(db, id).map(({record}) => record)) ?? [];
}

/**
 * 取当前分支的记录，默认包含其他分支绑定方案的评审
 * @param slug 项目代号
 * @param branchOnly 是否仅查当前分支
 */
function projectReviewRows(slug: string, branchOnly = false) {
    const current = currentBranch();
    return readPlanning(paraxStateRoot(), slug, (db, id) => reviewRows(db, id, branchOnly ? current : undefined)
        .filter(({branch, record}) => branch === current || isPlanBound(record))) ?? [];
}

// CLI 接受的评审记录子命令
export const REVIEW_LOG_SUBCOMMANDS = [
    "write",
    "write-plan-review",
    "write-plan-design-review",
    "write-design-outside-voices",
    "write-autoplan",
    "render-report",
    "read",
] as const;
// 评审记录子命令
type ReviewLogSubcommand = (typeof REVIEW_LOG_SUBCOMMANDS)[number];
// render-report 的 --review 能填的规划评审
const PLAN_REPORT_REVIEWS: readonly string[] = ["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"];

/**
 * 校验字符串枚举字段
 * @param record 评审记录
 * @param field 字段名
 * @param allowed 合法取值
 * @returns 校验错误或空值
 */
function enumFieldError(
    record: Record<string, unknown>,
    field: string,
    allowed: readonly string[],
): string {
    const value = record[field];
    return typeof value === "string" && allowed.includes(value)
        ? ""
        : `${field} must be one of: ${allowed.join(", ")}`;
}

/**
 * 校验代码评审清单的嵌套记录
 * @param record 评审记录
 * @returns 校验错误或空值
 */
function checklistsShapeError(record: Record<string, unknown>): string {
    const checklists = record["checklists"];
    if (checklists === undefined) {
        return "";
    }
    if (!isRecord(checklists) || Object.keys(checklists).length === 0) {
        return "checklists must be a non-empty object when present";
    }
    for (const [name, value] of Object.entries(checklists)) {
        if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || !isRecord(value)) {
            return `checklists.${name} must be a checklist object`;
        }
        if (value["dispatched"] === true) {
            const allowed = new Set(["dispatched", "findings", "critical", "informational"]);
            if (Object.keys(value).some((field) => !allowed.has(field))) {
                return `checklists.${name} contains an unknown dispatched field`;
            }
            for (const field of ["findings", "critical", "informational"]) {
                if (!Number.isInteger(value[field]) || (value[field] as number) < 0) {
                    return `checklists.${name}.${field} must be a non-negative integer`;
                }
            }
            if (value["findings"] !== (value["critical"] as number) + (value["informational"] as number)) {
                return `checklists.${name}.findings must equal its severity counts`;
            }
            continue;
        }
        if (value["dispatched"] !== false) {
            return `checklists.${name}.dispatched must be boolean`;
        }
        if (
            Object.keys(value).length !== 2
            || !Object.hasOwn(value, "reason")
            || !(["scope", "gated", "small-diff", "error"] as const).includes(
                value["reason"] as "scope" | "gated" | "small-diff" | "error",
            )
        ) {
            return `checklists.${name} skipped entry has an invalid reason or fields`;
        }
    }
    return "";
}

/**
 * 校验代码评审场景字段
 * @param record 评审记录
 * @returns 校验错误或空值
 */
function casesShapeError(record: Record<string, unknown>): string {
    if (record["type"] !== "review") {
        return "";
    }
    const cases = record["cases"];
    if (cases === undefined) {
        return "";
    }
    if (!Array.isArray(cases) || cases.length === 0) {
        return "cases must be a non-empty array when present";
    }
    const scenarioIds = new Set<string>();
    for (const [index, item] of cases.entries()) {
        if (!isRecord(item)) {
            return `cases[${index}] must be an object`;
        }
        const allowed = new Set(["id", "implemented", "asserted"]);
        if (Object.keys(item).some((field) => !allowed.has(field))) {
            return `cases[${index}] contains an unknown field`;
        }
        const id = item["id"];
        if (typeof id !== "string" || id.trim() === "") {
            return `cases[${index}].id must be a non-empty string`;
        }
        if (scenarioIds.has(id)) {
            return `cases[${index}].id must be unique`;
        }
        scenarioIds.add(id);
        if (typeof item["implemented"] !== "boolean") {
            return `cases[${index}].implemented must be boolean`;
        }
        if (typeof item["asserted"] !== "boolean") {
            return `cases[${index}].asserted must be boolean`;
        }
    }
    return "";
}

/**
 * 校验评审记录的固定字段和值
 * @param record 评审记录
 * @returns 校验错误或空值
 */
function reviewRecordShapeError(record: Record<string, unknown>): string {
    const type = record["type"];
    if (typeof type !== "string" || !Object.hasOwn(REVIEW_CONTRACTS, type)) {
        return "type must be a known review record type";
    }
    const contract = type === "plan-design-review" && record["via"] === "autoplan"
        ? AUTOPLAN_DESIGN_REVIEW_CONTRACT
        : REVIEW_CONTRACTS[type]!;
    const required = contract.required;
    const statuses = contract.statuses;
    const allowed = new Set([
        ...COMMON_REVIEW_FIELDS,
        ...required,
        ...(contract.optional ?? []),
    ]);
    for (const key of Object.keys(record)) {
        if (!allowed.has(key)) {
            return `${type} record contains unknown field ${key}`;
        }
    }
    for (const field of ["type", "ts", "status", ...required]) {
        if (!Object.hasOwn(record, field)) {
            return `${type} record requires ${field}`;
        }
    }

    const timestamp = normalizeTimestamp(record["ts"]);
    if (timestamp === null) {
        return "ts must be a valid UTC ISO 8601 timestamp";
    }
    record["ts"] = timestamp;
    if (enumFieldError(record, "status", statuses)) {
        return `${type} ${enumFieldError(record, "status", statuses)}`;
    }
    if (typeof record["commit"] !== "string" || !/^[a-f0-9]{7,40}$/.test(record["commit"])) {
        return "commit must be the current Git commit";
    }

    return reviewNumbersAndVersionError(record)
        || reviewVoiceError(record, type)
        || reviewEnumsAndFlagsError(record, type)
        || reviewQaAndCountsError(record, type)
        || reviewTypeConsistencyError(record, type)
        || casesShapeError(record)
        || checklistsShapeError(record);
}

/**
 * 校验计数、分数、覆盖率和版本号
 * @param record 评审记录
 * @returns 校验错误或空值
 */
function reviewNumbersAndVersionError(record: Record<string, unknown>): string {
    for (const field of COUNT_FIELDS) {
        if (
            record[field] !== undefined
            && (!Number.isInteger(record[field]) || (record[field] as number) < 0)
        ) {
            return `${field} must be a non-negative integer`;
        }
    }
    for (const field of ["initial_score", "overall_score"]) {
        if (record[field] !== undefined
            && (!Number.isInteger(record[field]) || (record[field] as number) < 0 || (record[field] as number) > 10)) {
            return `${field} must be an integer in [0, 10]`;
        }
    }
    const qualityScore = record["quality_score"];
    if (
        qualityScore !== undefined
        && (
            typeof qualityScore !== "number"
            || !Number.isFinite(qualityScore)
            || qualityScore < 0
            || qualityScore > 10
        )
    ) {
        return "quality_score must be a number in [0, 10]";
    }
    const coverage = record["coverage_pct"];
    if (
        coverage !== undefined
        && (
            !Number.isInteger(coverage)
            || (coverage as number) < -1
            || (coverage as number) > 100
        )
    ) {
        return "coverage_pct must be -1 or an integer in [0, 100]";
    }
    if (record["version"] !== undefined && (typeof record["version"] !== "string" || !record["version"].trim())) {
        return "version must be a non-empty string";
    }
    return "";
}

/**
 * 校验外审身份、来源和评审阶段
 * @param record 评审记录
 * @param type 已校验的记录类型
 * @returns 校验错误或空值
 */
function reviewVoiceError(record: Record<string, unknown>, type: string): string {
    for (const field of VOICE_FIELDS) {
        if (Object.hasOwn(record, field)) {
            const error = enumFieldError(record, field, AGENT_NAMES);
            if (error) {
                return error;
            }
        }
    }
    if (record["source"] !== undefined) {
        const error = enumFieldError(record, "source", REVIEW_SOURCES);
        if (error) {
            return error;
        }
    }
    const sourceAgent = AGENT_NAMES.find((name) => record.source === `${name}-only` || record.source === `${name}+subagent`);
    if (sourceAgent && record.agent && record.agent !== sourceAgent) {
        return "agent must match source";
    }
    const agent = record.agent ?? (type === "codex-review" ? "codex" : sourceAgent);
    if (record.host && record.host === agent) {
        return "external agent must differ from host";
    }
    if (record["phase"] !== undefined) {
        const error = enumFieldError(
            record,
            "phase",
            ["plan-review", "plan-eng-review", "plan-case-review"],
        );
        if (error) {
            return error;
        }
    }
    if (type === "outside-voice") {
        const hasPlan = Object.hasOwn(record, "plan");
        const hasFindings = Object.hasOwn(record, "findings");
        if (!hasPlan || !hasFindings) {
            return `${record["phase"]} outside-voice record requires plan and findings`;
        }
        if (record["source"] === "unavailable") {
            return `${record["phase"]} outside-voice record cannot persist unavailable source`;
        }
        if (["plan-review", "plan-eng-review"].includes(String(record["phase"])) && isDualSource(record["source"])) {
            return `${record["phase"]} outside-voice record requires a single source`;
        }
    }
    return "";
}

/**
 * 校验评审枚举值和布尔标志
 * @param record 评审记录
 * @param type 已校验的记录类型
 * @returns 校验错误或空值
 */
function reviewEnumsAndFlagsError(record: Record<string, unknown>, type: string): string {
    if (record["via"] !== undefined) {
        const expected = type === "review" ? ["ship"] : ["autoplan"];
        const error = enumFieldError(record, "via", expected);
        if (error) {
            return error;
        }
    }
    if (record["gate"] !== undefined) {
        const gates = type === "codex-review"
            ? ["pass", "fail", "advisory"]
            : ["pass", "fail", "skipped", "informational"];
        const error = enumFieldError(record, "gate", gates);
        if (error) {
            return error;
        }
    }
    if (record["visual_status"] !== undefined) {
        const visualStatuses = ["pass", "fail", "unchecked", "unavailable"];
        const error = enumFieldError(record, "visual_status", visualStatuses);
        if (error) {
            return error;
        }
    }
    if (record["mode"] !== undefined) {
        const modes = type === "plan-review"
            ? [
                "SCOPE_EXPANSION",
                "SELECTIVE_EXPANSION",
                "HOLD_SCOPE",
                "SCOPE_REDUCTION",
            ]
            : ["FULL_REVIEW", "SCOPE_REDUCED"];
        const error = enumFieldError(record, "mode", modes);
        if (error) {
            return error;
        }
    }
    if (record["qa_result"] !== undefined) {
        const results = type === "qa"
            ? ["PASS", "FAIL", "UNVERIFIED"]
            : ["PASS", "FAIL", "UNVERIFIED", "NOT_APPLICABLE"];
        const error = enumFieldError(record, "qa_result", results);
        if (error) {
            return error;
        }
    }
    if (record["owner"] !== undefined) {
        const error = enumFieldError(record, "owner", ["qa", "qa-only"]);
        if (error) {
            return error;
        }
    }
    if (record["verification_result"] !== undefined) {
        const error = enumFieldError(record, "verification_result", ["pass", "fail", "skipped"]);
        if (error) {
            return error;
        }
    }
    for (const field of ["current", "qa_current"]) {
        if (record[field] !== undefined && typeof record[field] !== "boolean") {
            return `${field} must be boolean`;
        }
    }
    return "";
}

/**
 * 校验 QA 挂接信息和代码评审的问题计数
 * @param record 评审记录
 * @param type 已校验的记录类型
 * @returns 校验错误或空值
 */
function reviewQaAndCountsError(record: Record<string, unknown>, type: string): string {
    if (record["qa_run_id"] !== undefined) {
        const value = record["qa_run_id"];
        if (type === "review") {
            const detached = value === "not_attached";
            if (!(detached || (typeof value === "string" && UUID_V4.test(value)))) {
                return "review qa_run_id must be a UUID or not_attached";
            }
            if (
                detached
                && !(record["qa_result"] === "NOT_APPLICABLE" && record["qa_current"] === false)
            ) {
                return "not_attached Review QA requires NOT_APPLICABLE and qa_current false";
            }
            if (!detached && record["qa_result"] === "NOT_APPLICABLE") {
                return "attached Review QA must preserve its actual result";
            }
        }
        if (type === "ship") {
            const absent = value === "none";
            if (!(absent || (typeof value === "string" && UUID_V4.test(value)))) {
                return "ship qa_run_id must be a UUID or none";
            }
            if (
                absent
                && !(record["qa_result"] === "NOT_APPLICABLE" && record["qa_unverified"] === 0)
            ) {
                return "Ship without QA requires none, NOT_APPLICABLE, and zero unverified";
            }
            if (!absent && record["qa_result"] === "NOT_APPLICABLE") {
                return "attached Ship QA must preserve its actual result";
            }
        }
    }
    if (type === "review") {
        const qaFields = ["qa_run_id", "qa_result", "qa_current"];
        const present = qaFields.filter((field) => record[field] !== undefined).length;
        if (present !== 0 && present !== qaFields.length) {
            return "review QA attachment requires qa_run_id, qa_result, and qa_current together";
        }
        if (
            (record["issues_found"] as number)
            !== (record["critical"] as number) + (record["informational"] as number)
        ) {
            return "review issues_found must equal the unresolved severity counts";
        }
        const expected = record["critical"] === 0 && record["informational"] === 0
            ? "clean"
            : "issues_found";
        if (record["status"] !== expected) {
            return `review status must be ${expected} for its unresolved severity counts`;
        }
    }
    return "";
}

/**
 * 按记录类型核对状态和相关字段是否一致
 * @param record 评审记录
 * @param type 已校验的记录类型
 * @returns 校验错误或空值
 */
function reviewTypeConsistencyError(record: Record<string, unknown>, type: string): string {
    if (
        type === "plan-case-review"
        || (type === "plan-design-review" && record["via"] === "autoplan")
    ) {
        if ((record["unresolved"] as number) > (record["issues_found"] as number)) {
            return `${type} unresolved must not exceed issues_found`;
        }
    }
    if (type === "plan-case-review" && record["status"] === "clean" && record["unresolved"] !== 0) {
        return "clean plan-case-review requires zero unresolved decisions";
    }
    if (type === "plan-review") {
        if (
            (record["scope_accepted"] as number)
            + (record["scope_deferred"] as number)
            > (record["scope_proposed"] as number)
        ) {
            return "plan-review accepted and deferred scope must not exceed proposed scope";
        }
        if (
            (record["mode"] === "HOLD_SCOPE" || record["mode"] === "SCOPE_REDUCTION")
            && (
                record["scope_proposed"] !== 0
                || record["scope_accepted"] !== 0
                || record["scope_deferred"] !== 0
            )
        ) {
            return "HOLD_SCOPE and SCOPE_REDUCTION require zero scope counts";
        }
        const expected = record["unresolved"] === 0 && record["critical_gaps"] === 0
            ? "clean"
            : "issues_open";
        if (record["status"] !== expected) {
            return `plan-review status must be ${expected} for its unresolved and critical_gaps counts`;
        }
    }
    if (type === "plan-design-review" && record["via"] !== "autoplan") {
        const expected = (record["overall_score"] as number) >= 8 && record["unresolved"] === 0
            ? "clean"
            : "issues_open";
        if (record["status"] !== expected) {
            return `plan-design-review status must be ${expected} for its overall_score and unresolved`;
        }
    }
    if (type === "plan-design-review" && record["via"] === "autoplan") {
        if (record["status"] === "clean" && record["unresolved"] !== 0) {
            return "clean plan-design-review requires zero unresolved decisions";
        }
        if (record["visual_status"] === "fail" && record["status"] !== "issues_found") {
            return "failed plan-design-review visual evidence requires issues_found status";
        }
    }
    if (type === "plan-eng-review") {
        const expected = record["unresolved"] === 0 && record["critical_gaps"] === 0
            ? "clean"
            : "issues_open";
        if (record["status"] !== expected) {
            return `plan-eng-review status must be ${expected} for its unresolved and critical_gaps counts`;
        }
    }
    if (type === "outside-voice" && ["plan-review", "plan-eng-review"].includes(String(record["phase"]))) {
        const expected = record["findings"] === 0 ? "clean" : "issues_found";
        if (record["status"] !== expected) {
            return `${record["phase"]} outside-voice status must be ${expected} for its findings count`;
        }
    }
    if (type === "design-review-lite") {
        const expected = record["findings"] === 0 ? "clean" : "issues_found";
        if (record["status"] !== expected) {
            return `design-review-lite status must be ${expected} for its findings count`;
        }
        // 已修机械缺陷和视觉建议都算在总发现数里
        if (
            Number.isInteger(record["findings"])
            && (record["mechanical_issues"] as number)
            + (record["unresolved_visual_recommendations"] as number)
            > (record["findings"] as number)
        ) {
            return "design-review-lite mechanical_issues and unresolved_visual_recommendations must not exceed findings";
        }
    }
    if (
        (type === "autoplan-voices" || type === "outside-voice" || type === "adversarial-review")
        && !isDualSource(record["source"])
        && (record["consensus_confirmed"] !== 0 || record["consensus_disagree"] !== 0)
    ) {
        return `${type} single-source or unavailable evidence requires zero consensus counts`;
    }
    if (
        type === "adversarial-review"
        && record["gate"] === "fail"
        && record["status"] !== "issues_found"
    ) {
        return "failed adversarial-review gate requires issues_found status";
    }
    if (type === "codex-review") {
        const findings = record["findings"] as number;
        const fixed = record["findings_fixed"] as number;
        if (fixed > findings) {
            return "codex-review findings_fixed must not exceed findings";
        }
        const gate = record["gate"];
        let expected = "clean";
        if (gate !== "pass" && (gate === "fail" || findings > 0)) {
            expected = "issues_found";
        }
        if (record["status"] !== expected) {
            return `codex-review status must be ${expected} for its gate and findings`;
        }
    }
    if (type === "ship") {
        if (
            typeof record["version"] !== "string"
            || !/^(?:none|(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.test(record["version"])
        ) {
            return "Ship version must be none or a three-part numeric version";
        }
        const total = record["plan_items_total"];
        const done = record["plan_items_done"];
        if (
            !Number.isInteger(total)
            || (total as number) < -1
            || !Number.isInteger(done)
            || (done as number) < -1
        ) {
            return "plan item counts must be -1 or non-negative integers";
        }
        // 无法审计时两个完成度计数都保留为未知
        if ((total === -1) !== (done === -1)) {
            return "unknown plan item counts must both be -1";
        }
        if ((done as number) > (total as number)) {
            return "plan_items_done must not exceed plan_items_total";
        }
    }
    return "";
}

/**
 * 校验评审发现的实际处理结果
 * @param record 评审记录
 * @returns 校验错误或空值
 */
function findingsShapeError(record: Record<string, unknown>): string {
    const type = record["type"];
    const findings = record["findings"];
    if (
        type === "codex-review"
        || type === "design-review-lite"
        || type === "outside-voice"
    ) {
        return Number.isInteger(findings) && (findings as number) >= 0
            ? ""
            : `${type} findings must be a non-negative integer`;
    }
    if (type !== "review" || findings === undefined) {
        return "";
    }
    if (!Array.isArray(findings) || findings.length === 0) {
        return "review findings must be a non-empty array when present";
    }
    for (const [index, item] of findings.entries()) {
        if (!isRecord(item)) {
            return `findings[${index}] must be an object`;
        }
        const allowed = new Set(["action", "file", "confidence"]);
        if (Object.keys(item).some((field) => !allowed.has(field))) {
            return `findings[${index}] contains an unknown field`;
        }
        const action = item["action"];
        if (!(action === "skipped" || action === "fixed" || action === "auto-fixed")) {
            return `findings[${index}].action must be skipped, fixed, or auto-fixed`;
        }
        const confidence = item["confidence"];
        if (!Number.isInteger(confidence) || (confidence as number) < 1 || (confidence as number) > 10) {
            return `findings[${index}].confidence must be an integer in [1, 10]`;
        }
        const file = item["file"];
        if ((action === "skipped" || file !== undefined) && (typeof file !== "string" || file.trim() === "")) {
            return `findings[${index}].file must be a non-empty string for action ${action}`;
        }
    }
    return "";
}

/**
 * 校验 QA 评审记录的机器字段
 * @param record 评审记录
 * @returns 校验错误或空值
 */
function qaShapeError(record: Record<string, unknown>): string {
    if (record["type"] !== "qa") {
        return "";
    }
    if (
        typeof record["run_id"] !== "string"
        || !UUID_V4.test(record["run_id"])
    ) {
        return "QA record requires a lowercase UUID run_id";
    }
    const result = record["qa_result"];
    let expectedStatus = "unverified";
    if (result === "PASS") {
        expectedStatus = "clean";
    } else if (result === "FAIL") {
        expectedStatus = "issues";
    }
    if (record["status"] !== expectedStatus) {
        return `QA record status must be ${expectedStatus} when qa_result is ${result}`;
    }
    return "";
}

/**
 * 返回评审记录的完整结构错误
 * @param record 评审记录
 * @returns 校验错误或空值
 */
function completeReviewRecordError(record: Record<string, unknown>): string {
    return reviewRecordShapeError(record)
        || findingsShapeError(record)
        || qaShapeError(record)
        || reviewPlanError(record);
}

/**
 * 按固定顺序整理评审清单
 * @param value 清单对象
 * @returns 固定顺序的清单对象
 */
function canonicalChecklists(value: unknown): Record<string, unknown> {
    const checklists = value as Record<string, Record<string, unknown>>;
    const result: Record<string, unknown> = {};
    for (const name of Object.keys(checklists).sort()) {
        const entry = checklists[name]!;
        result[name] = entry["dispatched"] === true
            ? {
                dispatched: true,
                findings: entry["findings"],
                critical: entry["critical"],
                informational: entry["informational"],
            }
            : {dispatched: false, reason: entry["reason"]};
    }
    return result;
}

/**
 * 按固定顺序整理评审发现
 * @param value 发现数组
 * @returns 固定顺序的发现数组
 */
function canonicalFindings(value: unknown): Record<string, unknown>[] {
    return (value as Record<string, unknown>[]).map((finding) => Object.fromEntries(
        ["action", "file", "confidence"]
            .filter((field) => Object.hasOwn(finding, field))
            .map((field) => [field, finding[field]]),
    ));
}

/**
 * 按固定顺序整理 CASE 场景
 * @param value 场景数组
 * @returns 固定顺序的场景数组
 */
function canonicalCases(value: unknown): Record<string, unknown>[] {
    return (value as Record<string, unknown>[]).map((item) => ({
        id: item["id"],
        implemented: item["implemented"],
        asserted: item["asserted"],
    }));
}

/**
 * 按类型固定字段顺序整理评审记录
 * @param record 已校验评审记录
 * @returns 规范评审记录
 */
function canonicalReviewRecord(record: Record<string, unknown>): Record<string, unknown> {
    const type = record["type"] as string;
    const contract = type === "plan-design-review" && record["via"] === "autoplan"
        ? AUTOPLAN_DESIGN_REVIEW_CONTRACT
        : REVIEW_CONTRACTS[type]!;
    let fields: string[];
    if ((type === "plan-design-review" && record["via"] !== "autoplan") || type === "design-outside-voices") {
        fields = ["type", "ts", "status", ...contract.required, ...(contract.optional ?? []), "commit"];
    } else if (type === "outside-voice") {
        fields = [
            ...COMMON_REVIEW_FIELDS,
            "plan", "phase", "source", "findings", ...VOICE_FIELDS,
            "consensus_confirmed", "consensus_disagree",
        ];
    } else {
        fields = [...COMMON_REVIEW_FIELDS, ...contract.required, ...(contract.optional ?? [])];
    }
    return Object.fromEntries(fields
        .filter((field) => Object.hasOwn(record, field))
        .map((field) => {
            const value = record[field];
            if (field === "checklists") {
                return [field, canonicalChecklists(value)];
            }
            if (field === "findings" && type === "review") {
                return [field, canonicalFindings(value)];
            }
            if (field === "cases") {
                return [field, canonicalCases(value)];
            }
            return [field, value];
        }));
}

/**
 * 校验完整评审记录并返回规范字段顺序
 * @param value 待校验值
 * @param source 错误来源
 * @returns 规范评审记录
 */
function validateCompleteReviewRecord(
    value: unknown,
    source: string,
): Record<string, unknown> {
    if (!isRecord(value)) {
        throw new Error(`${source}: record must be a JSON object`);
    }
    const error = completeReviewRecordError(value);
    if (error) {
        throw new Error(`${source}: ${error}`);
    }
    return canonicalReviewRecord(value);
}

// 评审记录 CLI 参数解析结果
type ReviewLogArgvParseResult =
    | {ok: true; value: {
        cmd: ReviewLogSubcommand;
        inputPath?: string;
        planPath?: string;
        branchOnly?: boolean;
        review?: string;
        crossModel?: string;
        unresolvedItems?: string[];
    }}
    | {ok: false; error: string};

/**
 * 解析评审记录 CLI 参数
 * @param argv CLI 参数
 * @returns 参数解析结果
 */
export function parseReviewLogArgv(argv: readonly string[]): ReviewLogArgvParseResult {
    const [rawCmd = "", ...args] = argv;
    if (!(REVIEW_LOG_SUBCOMMANDS as readonly string[]).includes(rawCmd)) {
        return {ok: false, error: `unknown subcommand (${REVIEW_LOG_SUBCOMMANDS.join(" | ")})`};
    }
    if (rawCmd === "write-autoplan") {
        if (args.length !== 2 || args.some((arg) => arg === "")) {
            return {
                ok: false,
                error: `${rawCmd} requires <plan.md> <input.json>`,
            };
        }
        return {
            ok: true,
            value: {
                cmd: rawCmd,
                planPath: args[0]!,
                inputPath: resolve(args[1]!),
            },
        };
    }
    if (rawCmd === "write-design-outside-voices" && args.length === 0) {
        return {ok: true, value: {cmd: rawCmd}};
    }
    if (rawCmd === "render-report") {
        const [planPath = "", reviewFlag, review = "", crossModelFlag, crossModel = "", ...rest] = args;
        if (
            planPath === "" || reviewFlag !== "--review" || !PLAN_REPORT_REVIEWS.includes(review)
            || crossModelFlag !== "--cross-model" || args.length < 5 || rest.length % 2 !== 0
            || rest.some((arg, index) => index % 2 === 0 && arg !== "--unresolved")
        ) {
            return {
                ok: false,
                error: `render-report requires <plan.md> --review <${PLAN_REPORT_REVIEWS.join("|")}>`
                    + " --cross-model <line> [--unresolved <item>]...",
            };
        }
        if (/[\r\n]/.test(crossModel)) {
            return {ok: false, error: "render-report --cross-model must be one line"};
        }
        const unresolvedItems = rest.filter((_, index) => index % 2 === 1);
        if (unresolvedItems.some((item) => /[\r\n]/.test(item))) {
            return {ok: false, error: "render-report --unresolved must be one line"};
        }
        return {
            ok: true,
            value: {
                cmd: rawCmd,
                planPath,
                review,
                crossModel: crossModel.trim(),
                unresolvedItems: unresolvedItems.map((item) => item.trim()).filter((item) => item !== ""),
            },
        };
    }
    if (
        rawCmd === "write-plan-review"
        || rawCmd === "write-plan-design-review"
        || rawCmd === "write-design-outside-voices"
    ) {
        if (args.length !== 1 || args[0] === "") {
            return {
                ok: false,
                error: `${rawCmd} requires <plan.md>`,
            };
        }
        return {
            ok: true,
            value: {
                cmd: rawCmd,
                planPath: args[0]!,
            },
        };
    }
    if (rawCmd === "read" && args.length === 1 && args[0] === "--branch") {
        return {ok: true, value: {cmd: rawCmd, branchOnly: true}};
    }
    if (args.length > 0) {
        return {
            ok: false,
            error: `unexpected positional argument "${args[0]}" — slug is auto-derived, JSON goes to stdin (write) or no args (read)`,
        };
    }
    return {ok: true, value: {cmd: rawCmd as ReviewLogSubcommand}};
}

/**
 * 校验调用方提供的一条评审语义记录
 * @param value 待校验值
 * @param source 错误来源
 * @returns 尚未补充写入器字段的记录
 */
function validateReviewInput(value: unknown, source: string): Record<string, unknown> {
    if (!isRecord(value)) {
        throw new Error(`${source}: record must be a JSON object`);
    }
    const writerOwnedField = WRITER_OWNED_FIELDS.find((field) => Object.hasOwn(value, field));
    if (writerOwnedField) {
        throw new Error(`${source}: ${writerOwnedField} is writer-owned and must not be supplied`);
    }
    return value;
}

/**
 * 校验语义输入对象的字段集合
 * @param value 待校验值
 * @param fields 必需字段
 * @param label 错误标签
 * @returns 经过收窄的对象
 */
function strictInputObject(
    value: unknown,
    fields: readonly string[],
    label: string,
): Record<string, unknown> {
    const allowed = fields.includes("source") ? [...fields, ...VOICE_FIELDS] : fields;
    if (!isRecord(value)
        || Object.keys(value).some((field) => !allowed.includes(field))
        || fields.some((field) => !Object.hasOwn(value, field))) {
        const optional = allowed === fields ? "" : "; optional: host, agent";
        throw new Error(`${label} requires exactly these fields: ${fields.join(", ")}${optional}`);
    }
    return value;
}

/**
 * 严格读取 standalone Plan Review 的批量语义输入
 * @returns 主评审和可选独立复核语义
 */
function readPlanReviewInput(): {
    planReview: Record<string, unknown>;
    outsideVoice: Record<string, unknown> | null;
} {
    const bytes = readFileSync(0);
    let text: string;
    try {
        text = new TextDecoder("utf-8", {fatal: true}).decode(bytes).trim();
    } catch {
        throw new Error("Plan Review input must be valid UTF-8");
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new Error("Plan Review input must be valid JSON");
    }
    const root = strictInputObject(
        parsed,
        ["planReview", "outsideVoice"],
        "Plan Review input",
    );
    const fields = [
        "unresolved", "critical_gaps", "issues_found", "mode",
        "scope_proposed", "scope_accepted", "scope_deferred",
    ];
    const planReview = strictInputObject(
        root["planReview"],
        fields,
        "Plan Review input planReview",
    );
    for (const field of fields.filter((key) => key !== "mode")) {
        if (!Number.isInteger(planReview[field]) || (planReview[field] as number) < 0) {
            throw new Error(`Plan Review input ${field} must be a non-negative integer`);
        }
    }
    const modeError = enumFieldError(planReview, "mode", [
        "SCOPE_EXPANSION",
        "SELECTIVE_EXPANSION",
        "HOLD_SCOPE",
        "SCOPE_REDUCTION",
    ]);
    if (modeError) {
        throw new Error(`Plan Review input ${modeError}`);
    }
    if (root["outsideVoice"] === null) {
        return {planReview, outsideVoice: null};
    }
    const outsideVoiceFields = [
        "source", "findings", "consensus_confirmed", "consensus_disagree",
    ];
    const outsideVoice = strictInputObject(
        root["outsideVoice"],
        outsideVoiceFields,
        "Plan Review input outsideVoice",
    );
    const sourceError = enumFieldError(
        outsideVoice,
        "source",
        SINGLE_SOURCES,
    );
    if (sourceError) {
        throw new Error(`Plan Review input outsideVoice ${sourceError}`);
    }
    for (const field of outsideVoiceFields.filter((key) => key !== "source")) {
        if (!Number.isInteger(outsideVoice[field]) || (outsideVoice[field] as number) < 0) {
            throw new Error(`Plan Review input outsideVoice ${field} must be a non-negative integer`);
        }
    }
    if (
        outsideVoice["consensus_confirmed"] !== 0 || outsideVoice["consensus_disagree"] !== 0
    ) {
        throw new Error("Plan Review input single-source Outside Voice requires zero consensus counts");
    }
    return {planReview, outsideVoice};
}

/**
 * 读取设计评审完成分数或可选检查的闭集语义输入
 * @param type 设计评审记录类型
 * @returns 经过字段校验的语义输入
 */
function readDesignReviewInput(type: "plan-design-review" | "design-outside-voices"): Record<string, unknown> {
    const bytes = readFileSync(0);
    let text: string;
    try {
        text = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`${type} input must be valid UTF-8`);
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new Error(`${type} input must be valid JSON`);
    }
    const key = type === "plan-design-review" ? "planDesignReview" : "designOutsideVoices";
    const root = strictInputObject(parsed, [key], `${type} input`);
    return strictInputObject(root[key], type === "plan-design-review"
        ? ["initial_score", "overall_score", "unresolved", "decisions_made"]
        : ["status", "source"], `${type} input ${key}`);
}

/**
 * 仅保留实际提供的外审身份
 * @param record 外审输入
 */
function voiceIdentity(record: Record<string, unknown>) {
    return Object.fromEntries(VOICE_FIELDS.filter((field) => Object.hasOwn(record, field)).map((field) => [field, record[field]]));
}

/**
 * 严格读取 Autoplan 评审批量语义输入
 * @param path 临时 JSON 输入路径
 * @returns 由写入器补齐固定身份后的评审记录
 */
function readAutoplanReviewInput(path: string): Record<string, unknown>[] {
    const text = readReviewText(path, "Autoplan review input");
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new Error("Autoplan review input must be valid JSON");
    }
    const root = strictInputObject(
        parsed,
        [
            "planReview", "planReviewVoice", "designReview",
            "engineeringReview", "engineeringReviewVoice",
        ],
        "Autoplan review input",
    );
    const planReview = strictInputObject(
        root["planReview"],
        [
            "unresolved", "critical_gaps", "issues_found", "mode",
            "scope_proposed", "scope_accepted", "scope_deferred",
        ],
        "Autoplan planReview",
    );
    const planReviewVoice = strictInputObject(
        root["planReviewVoice"],
        ["status", "source", "consensusConfirmed", "consensusDisagree"],
        "Autoplan planReviewVoice",
    );
    const engineeringReview = strictInputObject(
        root["engineeringReview"],
        [
            "status", "unresolved", "issuesFound", "criticalGaps", "mode",
        ],
        "Autoplan engineeringReview",
    );
    const engineeringReviewVoice = strictInputObject(
        root["engineeringReviewVoice"],
        ["status", "source", "consensusConfirmed", "consensusDisagree"],
        "Autoplan engineeringReviewVoice",
    );
    const records: Record<string, unknown>[] = [{
        type: "plan-review",
        status: planReview["unresolved"] === 0 && planReview["critical_gaps"] === 0
            ? "clean"
            : "issues_open",
        ...planReview,
        via: "autoplan",
    }, {
        type: "autoplan-voices",
        status: planReviewVoice["status"],
        source: planReviewVoice["source"],
        ...voiceIdentity(planReviewVoice),
        phase: "plan-review",
        via: "autoplan",
        consensus_confirmed: planReviewVoice["consensusConfirmed"],
        consensus_disagree: planReviewVoice["consensusDisagree"],
    }];
    if (root["designReview"] !== null) {
        const designReview = strictInputObject(
            root["designReview"],
            [
                "status", "unresolved", "issuesFound", "visualStatus",
            ],
            "Autoplan designReview",
        );
        records.push({
            type: "plan-design-review",
            status: designReview["status"],
            unresolved: designReview["unresolved"],
            issues_found: designReview["issuesFound"],
            visual_status: designReview["visualStatus"],
            via: "autoplan",
        });
    }
    records.push({
        type: "plan-eng-review",
        status: engineeringReview["status"],
        unresolved: engineeringReview["unresolved"],
        issues_found: engineeringReview["issuesFound"],
        critical_gaps: engineeringReview["criticalGaps"],
        mode: engineeringReview["mode"],
        via: "autoplan",
    }, {
        type: "autoplan-voices",
        status: engineeringReviewVoice["status"],
        source: engineeringReviewVoice["source"],
        ...voiceIdentity(engineeringReviewVoice),
        phase: "plan-eng-review",
        via: "autoplan",
        consensus_confirmed: engineeringReviewVoice["consensusConfirmed"],
        consensus_disagree: engineeringReviewVoice["consensusDisagree"],
    });
    return records;
}

interface BoundReviewPlan {
    id: string;
    planBasename: string;
    body: string;
}

/**
 * 从同一份正式方案取主键和评审正文
 * @param rawPlanPath 正式方案引用
 * @param slug 当前项目代号
 */
function validateReviewPlan(rawPlanPath: string, slug: string): BoundReviewPlan {
    const planBasename = basename(validateExistingPlanPath(rawPlanPath));
    const row = readPlanRow(paraxStateRoot(), slug, planBasename);
    return {id: row.id, planBasename, body: storedSnapshot(slug, row).body};
}

// Dashboard 和 Report 采用的评审有效期
const REVIEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;


/**
 * 过滤七天有效期内的评审记录
 * @param records 严格评审记录
 * @returns 未过期记录
 */
function freshReviewRecords(
    records: readonly Record<string, unknown>[],
): Record<string, unknown>[] {
    const cutoff = Date.now() - REVIEW_WINDOW_MS;
    return records.filter((record) => Date.parse(String(record["ts"])) >= cutoff);
}

/**
 * 返回时间最新的评审记录
 * @param records 评审记录
 * @returns 最新记录或空值
 */
function latestReviewRecord(
    records: readonly Record<string, unknown>[],
): Record<string, unknown> | null {
    return [...records]
        .sort((left, right) => String(left["ts"]).localeCompare(String(right["ts"])))
        .at(-1) ?? null;
}

/**
 * 将评审时间转换为固定显示格式
 * @param value 规范 ISO 时间
 * @returns UTC 日期和分钟
 */
function reviewDisplayTime(value: unknown): string {
    return String(value).slice(0, 16).replace("T", " ");
}

/**
 * 计算评审提交与当前提交的距离
 * @param commit 评审绑定的提交编号
 * @param head 当前提交编号
 * @returns 固定提交漂移说明
 */
function reviewCommitDrift(commit: unknown, head: string): string {
    if (commit === head) {
        return "current";
    }
    const count = gitOutput(["rev-list", "--count", `${String(commit)}..HEAD`], repositoryRoot()) ?? "";
    return /^\d+$/.test(count) ? `${count} commits` : "unknown, may be stale";
}

/**
 * 展示已知的宿主和外审身份
 * @param record 已校验的外审记录
 */
function voiceLabel(record: Record<string, unknown>): string {
    return `${record.host ? `; host ${record.host}` : ""}${record.agent ? `; agent ${record.agent}` : ""}`;
}

/**
 * 生成严格台账对应的 Dashboard
 * @param records 当前计划在有效期内的严格记录
 * @param skipEngReview 是否跳过工程评审要求
 * @returns 固定状态表
 */
function renderReviewDashboard(
    records: readonly Record<string, unknown>[],
    skipEngReview: boolean,
): string {
    const head = currentCommit();
    if (!head) {
        throw new Error("cannot resolve current Git commit");
    }
    const rows = [
        ["Plan Review", "plan-review"],
        ["Outside Voice", "outside-voice"],
        ["Plan Eng Review", "plan-eng-review"],
        ["Plan Design Review", "plan-design-review"],
        ["Plan Case Review", "plan-case-review"],
    ] as const;
    const lines = [
        "REVIEW STATUS",
        "",
        "| Review | Runs | Last Run | Status | Commit Drift |",
        "|--------|------|----------|--------|--------------|",
    ];
    for (const [label, type] of rows) {
        const matching = records.filter((record) => (
            record["type"] === type
            && (type !== "outside-voice" || ["plan-review", "plan-eng-review"].includes(String(record["phase"])))
        ));
        const latest = latestReviewRecord(matching);
        const outside = type === "outside-voice" && latest !== null
            ? ` (${String(latest["source"])}${voiceLabel(latest)}; ${String(latest["findings"])} findings`
                + `; ${String(latest["consensus_confirmed"])} confirmed; ${String(latest["consensus_disagree"])} disagree)`
            : "";
        const design = type === "plan-design-review" && latest !== null && latest["via"] !== "autoplan"
            ? `; score ${latest["initial_score"]} → ${latest["overall_score"]}`
                + `; ${latest["unresolved"]} unresolved; ${latest["decisions_made"]} decisions`
            : "";
        const caseReview = type === "plan-case-review" && latest !== null
            ? `; ${latest["issues_found"]} issues; ${latest["unresolved"]} unresolved`
            : "";
        const via = latest?.["via"] ? ` (via /${String(latest["via"])})` : "";
        const status = latest === null
            ? "not run"
            : `${String(latest["status"])}${outside}${design}${caseReview}${via}`;
        const lastRun = latest ? reviewDisplayTime(latest["ts"]) : "—";
        const drift = latest ? reviewCommitDrift(latest["commit"], head) : "—";
        lines.push(`| ${label} | ${matching.length} | ${lastRun} | ${status} | ${drift} |`);
    }
    const planReview = latestReviewRecord(
        records.filter((record) => record["type"] === "plan-review"),
    );
    lines.push(
        "",
        `| Mode | ${planReview?.["mode"] ?? "not run"} |`,
        `| Skip Eng Review | ${skipEngReview} |`,
    );
    return `${lines.join("\n")}\n`;
}

/**
 * 汇总指定记录类型的 Report 表格行
 * @param label 展示名称
 * @param trigger 触发方式
 * @param why 评审用途
 * @param records 匹配记录
 * @param findings 发现摘要生成器
 * @param reference 实际产物链接
 * @returns 固定 Markdown 表格行
 */
function reportRow(
    label: string,
    trigger: string,
    why: string,
    records: readonly Record<string, unknown>[],
    findings: (record: Record<string, unknown>) => string,
    reference = "",
): string {
    const latest = latestReviewRecord(records);
    if (latest === null) {
        return `| ${label} | ${trigger} | ${why} | 0 | not run | ${reference || "—"} |`;
    }
    const summary = `${findings(latest)}${reference ? ` · ${reference}` : ""}`;
    return `| ${label} | ${trigger} | ${why} | ${records.length} | ${latest["status"]} | ${summary} |`;
}

/**
 * 读取当前计划的独立 CASE 链接
 * @param plan 已严格读取的计划
 * @param slug 项目标识
 * @returns 实际产物的 Markdown 链接或空值
 */
function reviewCaseLink(plan: BoundReviewPlan, slug: string): string {
    const found = readPlanCase(plan.planBasename, plan.body, slug);
    return found === null ? "" : `[${basename(found.path)}](<${found.path}>)`;
}

/**
 * 生成当前计划的固定评审报告正文
 * @param records 当前计划在有效期内的严格记录
 * @param skipEngReview 是否跳过工程评审要求
 * @param caseLink 当前计划的独立 CASE 链接
 * @param codexReviews 当前分支在有效期内的外审记录
 * @param crossModel 模型交入的一行主审与外审发现比对结论，空值不写
 * @param review 当前规划评审
 * @param unresolvedItems 本次评审交入的未决项，每项一行
 * @returns 不含二级标题的 Markdown 正文
 */
function renderReviewReport(
    records: readonly Record<string, unknown>[],
    skipEngReview: boolean,
    caseLink: string,
    codexReviews: readonly Record<string, unknown>[],
    crossModel: string | undefined,
    review: string,
    unresolvedItems: readonly string[],
): string {
    /**
     * 按类型筛选评审记录
     * @param type 记录类型
     * @returns 该类型的记录
     */
    const byType = (type: string) => records.filter((record) => record["type"] === type);
    const planReviews = byType("plan-review");
    const outsideReviews = byType("outside-voice")
        .filter((record) => ["plan-review", "plan-eng-review"].includes(String(record["phase"])));
    const engineeringReviews = byType("plan-eng-review");
    const designReviews = byType("plan-design-review");
    const caseReviews = byType("plan-case-review");
    const latestPlan = latestReviewRecord(planReviews);
    const latestEngineering = latestReviewRecord(engineeringReviews);
    const latestDesign = latestReviewRecord(designReviews);
    const latestCase = latestReviewRecord(caseReviews);
    const latestCodex = latestReviewRecord(codexReviews);
    const agent = (latestCodex?.agent ?? "codex") as AgentName;
    const label = {codex: "Codex", claude: "Claude", agy: "AGY"}[agent];
    const lines = [
        "| Review | Trigger | Why | Runs | Status | Findings |",
        "|--------|---------|-----|------|--------|----------|",
        reportRow(
            "Plan Review",
            "plan-review",
            "Scope and technical direction",
            planReviews,
            (record) => (
                `${record["issues_found"]} issues · ${record["critical_gaps"]} critical gaps`
            ),
        ),
        reportRow(
            "Outside Voice",
            "automatic",
            "Independent plan challenge",
            outsideReviews,
            (record) => (
                `${record["findings"]} findings · ${record["consensus_confirmed"]} confirmed`
                + ` · ${record["consensus_disagree"]} disagree · ${record.source}${voiceLabel(record)}`
            ),
        ),
        reportRow(
            "Plan Eng Review",
            "plan-eng-review",
            "Architecture and tests",
            engineeringReviews,
            (record) => (
                `${record["issues_found"]} issues · ${record["critical_gaps"]} critical gaps`
            ),
        ),
        reportRow(
            "Plan Design Review",
            "plan-design-review",
            "UI and UX gaps",
            designReviews,
            (record) => record["via"] === "autoplan"
                ? `${record["issues_found"]} issues`
                : `score: ${record["initial_score"]}/10 → ${record["overall_score"]}/10, ${record["decisions_made"]} decisions`,
        ),
        reportRow(
            "Plan Case Review",
            "plan-case-review",
            "Confirmed business scenarios",
            caseReviews,
            (record) => `${record["issues_found"]} issues · ${record["unresolved"]} unresolved`,
            caseLink,
        ),
        reportRow(
            `${label} Review`,
            "codex review",
            "Independent second opinion, this branch",
            codexReviews,
            (record) => `${record["findings"]} findings · ${record["findings_fixed"]}/${record["findings"]} fixed`
                + ` · gate ${record["gate"]}${voiceLabel(record)}`,
        ),
        "",
    ];
    if (latestCodex !== null) {
        lines.push(
            `**${label.toUpperCase()}:** this branch · gate ${latestCodex["gate"]}`
            + ` · ${latestCodex["findings"]} findings · ${latestCodex["findings_fixed"]}/${latestCodex["findings"]} fixed`,
            "",
        );
    }
    if (crossModel) {
        lines.push(`**CROSS-MODEL:** ${crossModel}`, "");
    }
    const verdict: string[] = [];
    for (const [reviewLabel, record] of [
        ["Plan Review", latestPlan],
        ["Plan Design Review", latestDesign],
        ["Plan Case Review", latestCase],
        ["Plan Eng Review", latestEngineering],
    ] as const) {
        if (record?.["status"] === "clean") {
            verdict.push(`${reviewLabel} clean`);
        }
    }
    if (latestEngineering?.["status"] !== "clean" && !skipEngReview) {
        verdict.push("eng review required");
    }
    lines.push(
        `**VERDICT:** ${verdict.join("; ") || "No clean reviews"}`,
        `**MODE:** ${latestPlan?.["mode"] ?? "not run"}`,
        `**SCOPE:** proposed ${latestPlan?.["scope_proposed"] ?? 0}`
        + ` · accepted ${latestPlan?.["scope_accepted"] ?? 0} · deferred ${latestPlan?.["scope_deferred"] ?? 0}`,
        "",
    );
    // 当前评审这一类由本次逐项列出，不再计入此前评审的未决数
    const priorUnresolved = ([
        ["plan-review", latestPlan],
        ["plan-design-review", latestDesign],
        ["plan-case-review", latestCase],
        ["plan-eng-review", latestEngineering],
    ] as const)
        .filter(([type]) => type !== review)
        .reduce((sum, [, record]) => sum + Number(record?.["unresolved"] ?? 0), 0);
    if (unresolvedItems.length === 0 && priorUnresolved === 0) {
        lines.push("NO UNRESOLVED DECISIONS");
    } else {
        lines.push(
            "**UNRESOLVED DECISIONS:**",
            ...unresolvedItems.map((item) => `- ${item}`),
            ...(priorUnresolved > 0 ? [`+ ${priorUnresolved} unresolved from prior reviews`] : []),
        );
    }
    return `${lines.join("\n")}\n`;
}

/**
 * 将固定评审报告写入私有临时文件
 * @param content 固定报告正文
 * @returns 临时报告路径
 */
function writeReviewReportTemp(content: string): string {
    assertAbsoluteStateRoot();
    const directory = join(paraxStateRoot(), "tmp");
    mkdirSync(directory, {recursive: true});
    const path = join(directory, `review-report-${process.pid}-${randomUUID()}.md`);
    writeFileAtomic(path, content, 0o600);
    return path;
}

/**
 * 从标准输入读取一条评审记录
 * @returns 一条评审语义记录
 */
function readReviewStdin(): Record<string, unknown> {
    const bytes = readFileSync(0);
    let text: string;
    try {
        text = new TextDecoder("utf-8", {fatal: true}).decode(bytes).trim();
    } catch {
        throw new Error("review-log write: input must be valid UTF-8");
    }
    if (!text) {
        throw new Error("review-log write: empty input");
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        throw new Error(`review-log write: invalid JSON — ${(error as Error).message}`);
    }
    return validateReviewInput(parsed, "review-log write");
}

/**
 * 原子追加一批评审记录并去重精确重跑
 * @param slug 项目标识
 * @param inputs 调用方提供的语义记录
 * @param dedupePlanId 批量发布精确重跑时绑定的方案主键
 * @returns 台账路径和本次请求对应的严格记录
 */
function writeReviewRecords(
    slug: string,
    inputs: readonly Record<string, unknown>[],
    dedupePlanId?: string,
): ReviewWriteResult {
    const root = paraxStateRoot();
    const current = currentBranch();
    const commit = currentCommit();
    if (!commit) {
        throw new Error("cannot resolve current Git commit");
    }
    const requested = inputs.map((input) => validateCompleteReviewRecord(
        {...input, ts: "1970-01-01T00:00:00.000Z", commit}, "review-log write",
    ));
    return writePlanning(root, slug, (db, projectId, user) => {
        const rows = reviewRows(db, projectId);
        const firstTimestamp = rows.reduce((time, {record}) => Math.max(time, Date.parse(record.ts as string) + 1), Date.now());
        const cutoff = Date.now() - REVIEW_WINDOW_MS;
        const additions: Record<string, unknown>[] = [];
        const selected = requested.map((canonical) => {
            if (dedupePlanId) {
                let latest: typeof rows[number] | undefined;
                for (const row of rows) {
                    const {record, branch, planId} = row;
                    if (record.type === canonical.type && record.phase === canonical.phase
                        && (isPlanBound(canonical) ? planId === dedupePlanId : branch === current && record.plan === canonical.plan)
                        && Date.parse(String(record.ts)) >= cutoff && (!latest || String(record.ts) >= String(latest.record.ts))) {
                        latest = row;
                    }
                }
                if (latest?.branch === current && isDeepStrictEqual({...canonical, ts: latest.record.ts}, latest.record)) {
                    // Autoplan 先写需求审，取消设计时另起一轮，恢复设计时只复用本轮的设计审
                    const skippedDesign = canonical.type === "plan-review" && canonical.via === "autoplan"
                        && !requested.some(item => item.type === "plan-design-review")
                        && rows.some(row => row.planId === dedupePlanId && row.branch === current && row.record.commit === commit
                            && row.record.type === "plan-design-review" && row.record.via === "autoplan"
                            && String(row.record.ts) >= String(latest.record.ts));
                    const oldDesign = canonical.type === "plan-design-review" && String(latest.record.ts) < String(requested[0]!.ts);
                    if (!skippedDesign && !oldDesign) {
                        canonical.ts = latest.record.ts;
                        return canonical;
                    }
                }
            }
            canonical.ts = new Date(firstTimestamp + additions.length).toISOString();
            additions.push(canonical);
            return canonical;
        });
        const values = additions.map((record) => {
            const {type, status, mode, via, ts, plan} = record as Record<string, string>;
            return [newId(), user, ts!, user, ts!, projectId, type!, status!, mode ?? null, via ?? null,
                current, commit, projectId, plan ?? null, JSON.stringify(record)];
        });
        insertPlanningRows(db, `INSERT INTO parax_reviews (id, created_by, created_at, updated_by, updated_at,
            project_id, kind, status, mode, via, branch, commit_sha, plan_id, details_json)`,
        `(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
            (SELECT id FROM parax_plans WHERE project_id = ? AND plan_key = ?), ?)`, values);
        return {ledgerPath: paraxDbPath(root), records: selected};
    });
}

/**
 * 执行评审记录读写命令
 * @param argv CLI 参数
 * @returns 进程退出码
 */
function dispatch(argv: readonly string[]): number {
    const parsed = parseReviewLogArgv(argv);
    if (!parsed.ok) {
        process.stderr.write(`review-log: ${parsed.error}\n`);
        return 1;
    }
    const cmd = parsed.value.cmd;
    let slug: string;
    try {
        assertAbsoluteStateRoot();
        slug = deriveSlug(process.cwd(), false);
    } catch (error) {
        process.stderr.write(`review-log ${cmd}: ${(error as Error).message}\n`);
        return 1;
    }

    if (cmd === "write-plan-design-review" || cmd === "write-design-outside-voices") {
        try {
            const type = cmd === "write-plan-design-review" ? "plan-design-review" : "design-outside-voices";
            const input = readDesignReviewInput(type);
            let status = input["status"];
            if (type === "plan-design-review") {
                status = (input["overall_score"] as number) >= 8 && input["unresolved"] === 0 ? "clean" : "issues_open";
            }
            const record = {type, ...input, status};
            const planPath = parsed.value.planPath;
            const written = planPath === undefined
                ? writeReviewRecords(slug, [record])
                : writeReviewRecords(slug, [{...record, plan: validateReviewPlan(planPath, slug).planBasename}]);
            process.stdout.write(`${JSON.stringify(written)}\n`);
            return 0;
        } catch (error) {
            process.stderr.write(`review-log ${cmd}: ${(error as Error).message}\n`);
            return 1;
        }
    }

    if (cmd === "write-plan-review") {
        try {
            const input = readPlanReviewInput();
            const plan = validateReviewPlan(parsed.value.planPath!, slug);
            const status = input.planReview["unresolved"] === 0
                && input.planReview["critical_gaps"] === 0
                ? "clean"
                : "issues_open";
            const records: Record<string, unknown>[] = [{
                type: "plan-review",
                status,
                plan: plan.planBasename,
                ...input.planReview,
            }];
            if (input.outsideVoice !== null) {
                records.push({
                    type: "outside-voice",
                    status: input.outsideVoice["findings"] === 0
                        ? "clean"
                        : "issues_found",
                    plan: plan.planBasename,
                    phase: "plan-review",
                    ...input.outsideVoice,
                });
            }
            const written = writeReviewRecords(slug, records, plan.id);
            process.stdout.write(`${JSON.stringify(written)}\n`);
            return 0;
        } catch (error) {
            process.stderr.write(`review-log ${cmd}: ${(error as Error).message}\n`);
            return 1;
        }
    }

    if (cmd === "render-report") {
        try {
            // 让计划读取器沿用本次 CLI 已解析的项目标识
            process.env[PARAX_ENV.PROJECT_SLUG] = slug;
            const plan = validateReviewPlan(parsed.value.planPath!, slug);
            // 一次读取项目记录，两种展示用同一份快照
            const projectRows = projectReviewRows(slug);
            const records = freshReviewRecords(
                projectRows.filter(({planId}) => planId === plan.id).map(({record}) => record),
            );
            const skipEngReview = getConfigValue("skip_eng_review") === "true";
            const dashboard = renderReviewDashboard(records, skipEngReview);
            // 分支外审记录不绑定计划，项目记录里只含当前分支的
            const codexReviews = freshReviewRecords(projectRows.filter(({record}) => record["type"] === "codex-review")
                .map(({record}) => record));
            const reportPath = writeReviewReportTemp(renderReviewReport(
                records, skipEngReview, reviewCaseLink(plan, slug), codexReviews, parsed.value.crossModel,
                parsed.value.review!, parsed.value.unresolvedItems!,
            ));
            process.stdout.write(`${JSON.stringify({dashboard, reportPath})}\n`);
            return 0;
        } catch (error) {
            process.stderr.write(`review-log ${cmd}: ${(error as Error).message}\n`);
            return 1;
        }
    }

    if (cmd === "write" || cmd === "write-autoplan") {
        try {
            let written: ReviewWriteResult;
            if (cmd === "write") {
                written = writeReviewRecords(slug, [readReviewStdin()]);
            } else {
                const plan = validateReviewPlan(parsed.value.planPath!, slug);
                const inputs = readAutoplanReviewInput(parsed.value.inputPath!)
                    .map((record) => record["type"] === "autoplan-voices"
                        ? record
                        : {...record, plan: plan.planBasename});
                written = writeReviewRecords(slug, inputs, plan.id);
            }
            process.stdout.write(`${JSON.stringify(written)}\n`);
            return 0;
        } catch (error) {
            process.stderr.write(`review-log ${cmd}: ${(error as Error).message}\n`);
            return 1;
        }
    }

    if (cmd === "read") {
        try {
            // 默认带上其他分支绑定计划的记录；--branch 只给当前分支账本里的记录
            const records = projectReviewRows(slug, parsed.value.branchOnly).map(({record}) => record);
            process.stdout.write(JSON.stringify(records));
            process.stdout.write("\n---HEAD---\n");
            process.stdout.write(currentCommit() || "unknown");
            process.stdout.write("\n");
            return 0;
        } catch (error) {
            process.stderr.write(`review-log read: ${(error as Error).message}\n`);
            return 1;
        }
    }

    return 1;
}

if (import.meta.main) {
    // 设置退出码后等待标准输出完全写出
    process.exitCode = dispatch(process.argv.slice(2));
}
