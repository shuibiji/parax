#!/usr/bin/env bun
/**
 * @fileoverview 校验并读写项目评审记录
 */

import {existsSync, readFileSync, readdirSync} from "node:fs";
import {basename, join, resolve} from "node:path";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {collaborationPaths} from "../lib/project-settings.ts";
import {deriveSlug, sanitizeBranch} from "./parax-slug.ts";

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
// 分支评审台账固定文件名
const REVIEW_LOG_FILENAME = /^[a-z0-9]+(?:-[a-z0-9]+)*-reviews\.jsonl$/;
// 各类评审记录的字段和状态闭集
const REVIEW_CONTRACTS: Record<string, ReviewContract> = {
    "plan-review": {
        required: ["plan", "unresolved", "issues_found"],
        optional: ["via"],
        statuses: ["clean", "issues_found"],
    },
    "plan-design-review": {
        required: [
            "plan", "unresolved", "issues_found", "visual_status",
            "design_review_run_id", "approved_mockup_run_ids",
        ],
        optional: ["via"],
        statuses: ["clean", "issues_found"],
    },
    "plan-eng-review": {
        required: [
            "plan", "unresolved", "issues_found", "critical_gaps",
            "design_review_run_id", "approved_mockup_run_ids",
        ],
        optional: ["via", "risk_accepted"],
        statuses: ["clean", "issues_found"],
    },
    "plan-case": {
        required: ["plan", "design_review_run_id", "approved_mockup_run_ids"],
        statuses: ["clean"],
    },
    "autoplan-voices": {
        required: [
            "source", "phase", "via", "consensus_confirmed", "consensus_disagree",
        ],
        statuses: ["clean", "issues_found"],
    },
    "outside-voice": {
        required: ["source", "phase", "consensus_confirmed", "consensus_disagree"],
        statuses: ["clean", "issues_found"],
    },
    "adversarial-review": {
        required: ["source", "consensus_confirmed", "consensus_disagree", "gate"],
        statuses: ["clean", "issues_found"],
    },
    "codex-review": {
        required: ["gate", "findings", "findings_fixed"],
        statuses: ["clean", "issues_found"],
    },
    "design-review": {
        required: [
            "visual_status", "mode", "audit_id", "report_path",
            "issues_found", "issues_fixed", "unresolved",
        ],
        optional: ["plan"],
        statuses: ["clean", "issues_found"],
    },
    "design-review-lite": {
        required: [
            "frontend_files", "mechanical_issues", "unresolved_visual_recommendations",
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
            "visual_verification", "visual_audit_id",
        ],
        statuses: ["shipped"],
    },
};

// 必须保存为非负整数的计数字段
const COUNT_FIELDS = new Set([
    "unresolved",
    "issues_found",
    "critical_gaps",
    "consensus_confirmed",
    "consensus_disagree",
    "findings_fixed",
    "issues_fixed",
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
    const result = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    const commit = result.exitCode === 0 ? result.stdout.toString().trim() : "";
    return /^[a-f0-9]{7,40}$/.test(commit) ? commit : "";
}

/**
 * 列出会映射到同一台账文件名的本地分支
 * @returns 分支键及对应原始分支
 */
function branchKeyCollisions(): Map<string, string[]> {
    const result = Bun.spawnSync(
        ["git", "for-each-ref", "refs/heads", "--format=%(refname:short)"],
        {
            cwd: repositoryRoot(),
            stdout: "pipe",
            stderr: "pipe",
        },
    );
    if (result.exitCode !== 0) {
        throw new Error("cannot list local branches for review ledger allocation");
    }
    const byKey = new Map<string, string[]>();
    for (const branch of result.stdout.toString().split("\n").filter(Boolean).sort()) {
        const key = sanitizeBranch(branch);
        const branches = byKey.get(key) ?? [];
        branches.push(branch);
        byKey.set(key, branches);
    }
    return new Map([...byKey].filter(([, branches]) => branches.length > 1));
}

/**
 * 返回分支键冲突错误
 * @param key 清理后的分支键
 * @param collisions 当前仓库的分支键冲突
 * @returns 冲突错误或空值
 */
function branchKeyCollisionError(
    key: string,
    collisions: ReadonlyMap<string, string[]>,
): string {
    const branches = collisions.get(key);
    return branches
        ? `review ledger branch key collision: ${key} <- ${branches.join(", ")}`
        : "";
}

/**
 * 读取经过清理的当前分支名
 * @returns 当前分支名
 */
function safeBranch(): string {
    const raw = Bun.spawnSync(["git", "branch", "--show-current"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    const name = raw.exitCode === 0 ? raw.stdout.toString().trim() : "";
    if (!name) {
        throw new Error("cannot resolve current branch for review ledger");
    }
    const key = sanitizeBranch(name);
    const collision = branchKeyCollisionError(key, branchKeyCollisions());
    if (collision) {
        throw new Error(collision);
    }
    return key;
}

/**
 * 返回当前仓库根目录
 * @returns 仓库根目录或当前目录
 */
function repositoryRoot(): string {
    const result = Bun.spawnSync(["git","rev-parse","--show-toplevel"],{
        stdout: "pipe",
        stderr: "pipe",
    });
    return result.exitCode === 0
        ? resolve(result.stdout.toString().trim())
        : resolve(process.cwd());
}

/**
 * 返回项目评审记录目录
 * @param slug 项目标识
 * @returns 评审记录目录
 */
function reviewDir(slug: string): string {
    return collaborationPaths(repositoryRoot(), slug).reviewDir;
}

/**
 * 返回项目评审台账族的事务锁目标
 * @param slug 项目标识
 * @returns 台账族锁目标
 */
function reviewFamilyLockPath(slug: string): string {
    return join(reviewDir(slug), ".parax-review-ledgers");
}

/**
 * 返回当前分支的评审记录路径
 * @param slug 项目标识
 * @returns 评审记录路径
 */
function reviewLogPath(slug: string): string {
    const dir = reviewDir(slug);
    const branch = safeBranch();
    return join(dir,`${branch}-reviews.jsonl`);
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
        || type === "plan-case"
    ) {
        return validPlan
            ? ""
            : "planning review record requires a valid plan basename in canonical *-plan-YYYYMMDD-HHMMSS.md format";
    }
    if (type === "review" || type === "ship") {
        return plan === "none" || validPlan
            ? ""
            : `${type} record requires a canonical plan basename or none`;
    }
    if (type === "design-review" || type === "qa") {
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
 * 分支评审台账及其严格记录
 */
interface ReviewLedgerFile {
    path: string;
    records: Record<string, unknown>[];
}

/**
 * 严格读取项目全部分支评审台账
 * @param slug 项目标识
 * @returns 已验证分支台账
 */
function projectReviewLedgers(slug: string): ReviewLedgerFile[] {
    const dir = reviewDir(slug);
    if (!existsSync(dir)) {
        return [];
    }
    const candidates: string[] = [];
    const collisions = branchKeyCollisions();
    for (const file of readdirSync(dir).sort()) {
        if (!file.endsWith("-reviews.jsonl")) {
            continue;
        }
        if (!REVIEW_LOG_FILENAME.test(file)) {
            throw new Error(`invalid review ledger filename: ${file}`);
        }
        const key = file.slice(0, -"-reviews.jsonl".length);
        const collision = branchKeyCollisionError(key, collisions);
        if (collision) {
            throw new Error(collision);
        }
        candidates.push(join(dir, file));
    }
    return candidates.map((path) => ({path, records: readReviewLedger(path)}));
}

/**
 * 在项目台账族锁内读取全部分支记录
 * @param slug 项目标识
 * @returns 同一事务快照中的分支台账
 */
function readProjectReviewLedgers(slug: string): ReviewLedgerFile[] {
    return withFileLock(
        reviewFamilyLockPath(slug),
        "review ledger family read",
        () => projectReviewLedgers(slug),
    );
}

/**
 * 读取项目全部分支的严格评审记录
 * @param slug 项目标识
 * @returns 全部分支评审记录
 */
export function readAllProjectReviewRecords(
    slug: string = deriveSlug(),
): Record<string, unknown>[] {
    return readProjectReviewLedgers(slug).flatMap((ledger) => ledger.records);
}

/**
 * 读取当前分支和所有绑定计划的项目评审记录
 * @param slug 项目标识
 * @returns 可供当前项目消费的评审记录
 */
function projectReviewRecords(slug: string): Record<string, unknown>[] {
    const current = reviewLogPath(slug);
    const records: Record<string, unknown>[] = [];
    for (const ledger of readProjectReviewLedgers(slug)) {
        const includeBranchRows = ledger.path === current;
        for (const record of ledger.records) {
            if (includeBranchRows || isPlanBound(record)) {
                records.push(record);
            }
        }
    }
    return records;
}

// CLI 接受的评审记录子命令
export const REVIEW_LOG_SUBCOMMANDS = ["write", "read"] as const;
// 评审记录子命令
type ReviewLogSubcommand = (typeof REVIEW_LOG_SUBCOMMANDS)[number];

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
 * 校验字符串数组字段
 * @param record 评审记录
 * @param field 字段名
 * @returns 校验错误或空值
 */
function stringArrayError(record: Record<string, unknown>, field: string): string {
    const value = record[field];
    return Array.isArray(value)
        && value.every((item) => typeof item === "string" && item.trim() !== "")
        ? ""
        : `${field} must be an array of non-empty strings`;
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
 * 校验接受风险的字段组合
 * @param record 评审记录
 * @returns 校验错误或空值
 */
function riskAcceptedError(record: Record<string, unknown>): string {
    if (record["risk_accepted"] === undefined) {
        return "";
    }
    if (record["type"] !== "plan-eng-review" || record["status"] !== "issues_found") {
        return "risk_accepted is only valid on issues_found plan-eng-review records";
    }
    const risk = record["risk_accepted"];
    if (!isRecord(risk)) {
        return "risk_accepted must be an object";
    }
    const allowed = new Set(["by", "reason", "mitigations"]);
    if (Object.keys(risk).some((field) => !allowed.has(field))) {
        return "risk_accepted contains an unknown field";
    }
    for (const field of ["by", "reason", "mitigations"]) {
        if (typeof risk[field] !== "string" || risk[field].trim() === "") {
            return `risk_accepted.${field} must be a non-empty string`;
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
    const contract = REVIEW_CONTRACTS[type]!;
    const allowed = new Set([
        ...COMMON_REVIEW_FIELDS,
        ...contract.required,
        ...(contract.optional ?? []),
    ]);
    for (const key of Object.keys(record)) {
        if (!allowed.has(key)) {
            return `${type} record contains unknown field ${key}`;
        }
    }
    for (const field of ["type", "ts", "status", ...contract.required]) {
        if (!Object.hasOwn(record, field)) {
            return `${type} record requires ${field}`;
        }
    }

    const timestamp = normalizeTimestamp(record["ts"]);
    if (timestamp === null) {
        return "ts must be a valid UTC ISO 8601 timestamp";
    }
    record["ts"] = timestamp;
    if (enumFieldError(record, "status", contract.statuses)) {
        return `${type} ${enumFieldError(record, "status", contract.statuses)}`;
    }
    if (typeof record["commit"] !== "string" || !/^[a-f0-9]{7,40}$/.test(record["commit"])) {
        return "commit must be the current Git commit";
    }

    for (const field of COUNT_FIELDS) {
        if (
            record[field] !== undefined
            && (!Number.isInteger(record[field]) || (record[field] as number) < 0)
        ) {
            return `${field} must be a non-negative integer`;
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
    for (const field of [
        "design_review_run_id", "audit_id", "report_path", "version", "visual_audit_id",
    ]) {
        const value = record[field];
        if (value !== undefined && (typeof value !== "string" || value.trim() === "")) {
            return `${field} must be a non-empty string`;
        }
    }
    if (record["approved_mockup_run_ids"] !== undefined) {
        const error = stringArrayError(record, "approved_mockup_run_ids");
        if (error) {
            return error;
        }
        const runIds = record["approved_mockup_run_ids"] as string[];
        if (new Set(runIds).size !== runIds.length) {
            return "approved_mockup_run_ids must not contain duplicates";
        }
    }

    if (record["source"] !== undefined) {
        const sources = type === "adversarial-review"
            ? ["codex+subagent", "codex-only", "subagent-only"]
            : ["codex+subagent", "codex-only", "subagent-only", "unavailable"];
        const error = enumFieldError(record, "source", sources);
        if (error) {
            return error;
        }
    }
    if (record["phase"] !== undefined) {
        const error = enumFieldError(
            record,
            "phase",
            ["plan-review", "plan-eng-review", "plan-case"],
        );
        if (error) {
            return error;
        }
    }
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
        const statuses = type === "plan-design-review"
            ? ["pass", "fail", "unchecked", "unavailable"]
            : ["PASS", "FAIL", "UNVERIFIED", "not_applicable"];
        const error = enumFieldError(record, "visual_status", statuses);
        if (error) {
            return error;
        }
    }
    if (record["mode"] !== undefined) {
        const error = enumFieldError(
            record,
            "mode",
            ["full", "quick", "deep", "diff-aware", "regression"],
        );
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
    if (record["visual_verification"] !== undefined) {
        const error = enumFieldError(
            record,
            "visual_verification",
            ["pass", "fail_accepted", "not_applicable"],
        );
        if (error) {
            return error;
        }
    }
    for (const field of ["current", "qa_current"]) {
        if (record[field] !== undefined && typeof record[field] !== "boolean") {
            return `${field} must be boolean`;
        }
    }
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
            < (record["critical"] as number) + (record["informational"] as number)
        ) {
            return "review issues_found must cover the unresolved severity counts";
        }
        const expected = record["critical"] === 0 && record["informational"] === 0
            ? "clean"
            : "issues_found";
        if (record["status"] !== expected) {
            return `review status must be ${expected} for its unresolved severity counts`;
        }
    }
    if (
        type === "plan-review"
        || type === "plan-design-review"
        || type === "plan-eng-review"
    ) {
        if ((record["unresolved"] as number) > (record["issues_found"] as number)) {
            return `${type} unresolved must not exceed issues_found`;
        }
    }
    if (type === "plan-review" && record["status"] === "clean" && record["unresolved"] !== 0) {
        return "clean plan-review requires zero unresolved decisions";
    }
    if (type === "plan-design-review") {
        if (record["status"] === "clean" && record["unresolved"] !== 0) {
            return "clean plan-design-review requires zero unresolved decisions";
        }
        if (record["visual_status"] === "fail" && record["status"] !== "issues_found") {
            return "failed plan-design-review visual evidence requires issues_found status";
        }
    }
    if (type === "plan-eng-review") {
        if ((record["critical_gaps"] as number) > (record["issues_found"] as number)) {
            return "plan-eng-review critical_gaps must not exceed issues_found";
        }
        const expected = record["unresolved"] === 0 && record["critical_gaps"] === 0
            ? "clean"
            : "issues_found";
        if (record["status"] !== expected) {
            return `plan-eng-review status must be ${expected} for its unresolved and critical_gaps counts`;
        }
    }
    if (
        (type === "autoplan-voices" || type === "outside-voice" || type === "adversarial-review")
        && record["source"] !== "codex+subagent"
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
        const expected = gate === "pass"
            ? "clean"
            : gate === "fail" || findings > 0
                ? "issues_found"
                : "clean";
        if (record["status"] !== expected) {
            return `codex-review status must be ${expected} for its gate and findings`;
        }
        if (gate === "fail" && findings === 0) {
            return "failed codex-review gate requires at least one finding";
        }
    }
    if (type === "design-review") {
        if ((record["issues_fixed"] as number) > (record["issues_found"] as number)) {
            return "design-review issues_fixed must not exceed issues_found";
        }
        if ((record["unresolved"] as number) > (record["issues_found"] as number)) {
            return "design-review unresolved must not exceed issues_found";
        }
        const cleanVisual = record["visual_status"] === "PASS"
            || record["visual_status"] === "not_applicable";
        const expected = record["unresolved"] === 0 && cleanVisual
            ? "clean"
            : "issues_found";
        if (record["status"] !== expected) {
            return `design-review status must be ${expected} for its unresolved and visual status`;
        }
    }
    if (type === "ship") {
        if (
            typeof record["version"] !== "string"
            || !/^(?:none|\d+\.\d+\.\d+)$/.test(record["version"])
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
        // 未知计划计数必须成对出现并对应跳过验证
        if ((total === -1) !== (done === -1)) {
            return "unknown plan item counts must both be -1";
        }
        if (total === -1 && record["verification_result"] !== "skipped") {
            return "unknown plan item counts require skipped verification";
        }
        if ((done as number) > (total as number)) {
            return "plan_items_done must not exceed plan_items_total";
        }
        const visualNotApplicable = record["visual_verification"] === "not_applicable";
        if (visualNotApplicable !== (record["visual_audit_id"] === "none")) {
            return "Ship visual verification and visual_audit_id do not describe the same evidence";
        }
    }
    return riskAcceptedError(record)
        || casesShapeError(record)
        || checklistsShapeError(record);
}

/**
 * 校验评审发现的跨轮去重字段
 *
 * 只要求 skipped 发现带有可核实的 fingerprint file 和 file_sha
 * @param record 评审记录
 * @returns 校验错误或空值
 */
function findingsShapeError(record: Record<string, unknown>): string {
    const type = record["type"];
    const findings = record["findings"];
    if (type === "codex-review") {
        return Number.isInteger(findings) && (findings as number) >= 0
            ? ""
            : "codex-review findings must be a non-negative integer";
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
        const allowed = new Set(["fingerprint", "action", "file", "file_sha", "confidence"]);
        if (Object.keys(item).some((field) => !allowed.has(field))) {
            return `findings[${index}] contains an unknown field`;
        }
        const fingerprint = item["fingerprint"];
        if (typeof fingerprint !== "string" || fingerprint.trim() === "") {
            return `findings[${index}].fingerprint must be a non-empty string`;
        }
        const action = item["action"];
        if (!(action === "skipped" || action === "fixed" || action === "auto-fixed")) {
            return `findings[${index}].action must be skipped, fixed, or auto-fixed`;
        }
        const confidence = item["confidence"];
        if (!Number.isInteger(confidence) || (confidence as number) < 1 || (confidence as number) > 10) {
            return `findings[${index}].confidence must be an integer in [1, 10]`;
        }
        if (action !== "skipped") {
            continue;
        }
        const file = item["file"];
        if (typeof file !== "string" || file.trim() === "") {
            return `findings[${index}] has action:"skipped" but no usable \`file\``;
        }
        const fileSha = item["file_sha"];
        if (typeof fileSha !== "string" || !/^[a-f0-9]{40}$/.test(fileSha)) {
            return `findings[${index}] has action:"skipped" but no usable \`file_sha\``;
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
    if (!( ["qa", "qa-only"] as const).includes(record["owner"] as "qa" | "qa-only")) {
        return "QA record owner must be qa or qa-only";
    }
    if (
        typeof record["run_id"] !== "string"
        || !UUID_V4.test(record["run_id"])
    ) {
        return "QA record requires a lowercase UUID run_id";
    }
    const result = record["qa_result"] as "PASS" | "FAIL" | "UNVERIFIED";
    if (!("PASS" === result || "FAIL" === result || "UNVERIFIED" === result)) {
        return "QA record qa_result must be PASS, FAIL, or UNVERIFIED";
    }
    const expectedStatus = result === "PASS" ? "clean" : result === "FAIL" ? "issues" : "unverified";
    if (record["status"] !== expectedStatus) {
        return `QA record status must be ${expectedStatus} when qa_result is ${result}`;
    }
    if (!Number.isInteger(record["unverified"]) || (record["unverified"] as number) < 0) {
        return "QA record unverified must be a non-negative integer";
    }
    if (typeof record["current"] !== "boolean") {
        return "QA record current must be boolean";
    }
    if (typeof record["commit"] !== "string" || !/^[a-f0-9]{7,40}$/.test(record["commit"])) {
        return "QA record requires a commit hash";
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
        ["fingerprint", "action", "file", "file_sha", "confidence"]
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
 * 按固定顺序整理接受风险记录
 * @param value 接受风险对象
 * @returns 固定顺序的接受风险对象
 */
function canonicalRiskAccepted(value: unknown): Record<string, unknown> {
    const risk = value as Record<string, unknown>;
    return {
        by: risk["by"],
        reason: risk["reason"],
        mitigations: risk["mitigations"],
    };
}

/**
 * 按类型固定字段顺序整理评审记录
 * @param record 已校验评审记录
 * @returns 规范评审记录
 */
function canonicalReviewRecord(record: Record<string, unknown>): Record<string, unknown> {
    const type = record["type"] as string;
    const contract = REVIEW_CONTRACTS[type]!;
    const fields = [
        ...COMMON_REVIEW_FIELDS,
        ...contract.required,
        ...(contract.optional ?? []),
    ];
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
            if (field === "risk_accepted") {
                return [field, canonicalRiskAccepted(value)];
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

/**
 * 序列化完整分支评审台账
 * @param records 已校验评审记录
 * @returns 规范 JSONL 字节
 */
function serializeReviewLedger(records: readonly Record<string, unknown>[]): string {
    return `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
}

/**
 * 分配项目台账族内单调递增的事件时间
 * @param ledgers 已严格解析的全部分支台账
 * @returns 当前事务的唯一规范时间
 */
function nextReviewTimestamp(ledgers: readonly ReviewLedgerFile[]): string {
    let latest = 0;
    for (const ledger of ledgers) {
        for (const record of ledger.records) {
            latest = Math.max(latest, Date.parse(record["ts"] as string));
        }
    }
    return new Date(Math.max(Date.now(), latest + 1)).toISOString();
}

/**
 * 严格读取完整分支评审台账
 * @param path 评审台账路径
 * @returns 已校验评审记录
 */
function readReviewLedger(path: string): Record<string, unknown>[] {
    if (!existsSync(path)) {
        return [];
    }
    let text: string;
    try {
        text = readFileSync(path, "utf8");
    } catch {
        throw new Error(`cannot read review ledger ${path}`);
    }
    if (
        text.length === 0
        || text.includes("\0")
        || text.includes("\r")
        || !text.endsWith("\n")
        || text.endsWith("\n\n")
    ) {
        throw new Error(`review ledger must use LF and exactly one final newline: ${path}`);
    }
    const lines = text.slice(0, -1).split("\n");
    if (lines.some((line) => line.length === 0)) {
        throw new Error(`review ledger contains a blank record: ${path}`);
    }
    const records = lines.map((line, index) => {
        let parsed: unknown;
        try {
            parsed = JSON.parse(line);
        } catch {
            throw new Error(`review ledger has invalid JSON at line ${index + 1}: ${path}`);
        }
        return validateCompleteReviewRecord(parsed, `review ledger line ${index + 1}`);
    });
    if (serializeReviewLedger(records) !== text) {
        throw new Error(`review ledger bytes are not canonical: ${path}`);
    }
    return records;
}

// 评审记录 CLI 参数解析结果
export type ReviewLogArgvParseResult =
    | {ok: true; value: {cmd: ReviewLogSubcommand}}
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
    if (args.length > 0) {
        return {
            ok: false,
            error: `unexpected positional argument "${args[0]}" — slug is auto-derived, JSON goes to stdin (write) or no args (read)`,
        };
    }
    return {ok: true, value: {cmd: rawCmd as ReviewLogSubcommand}};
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
    const slug = deriveSlug();

    if (cmd === "write") {
        let text = "";
        try {
            text = readFileSync(0, "utf8").trim();
        } catch {
            process.stderr.write("review-log write: cannot read stdin\n");
            return 1;
        }
        if (!text) {
            process.stderr.write("review-log write: empty input, skipping\n");
            return 1;
        }

        let record: unknown;
        try {
            record = JSON.parse(text);
        } catch (error) {
            process.stderr.write(`review-log write: invalid JSON — ${(error as Error).message}\n`);
            return 1;
        }
        if (typeof record !== "object" || record === null || Array.isArray(record)) {
            process.stderr.write("review-log write: record must be a JSON object\n");
            return 1;
        }
        const object = record as Record<string, unknown>;
        const writerOwnedField = WRITER_OWNED_FIELDS.find((field) => Object.hasOwn(object, field));
        if (writerOwnedField) {
            process.stderr.write(
                `review-log write: ${writerOwnedField} is writer-owned and must not be supplied\n`,
            );
            return 1;
        }
        try {
            validateCompleteReviewRecord(
                {...object, ts: "1970-01-01T00:00:00.000Z", commit: "abcdef0"},
                "review-log write",
            );
        } catch (error) {
            process.stderr.write(`${(error as Error).message}\n`);
            return 1;
        }
        let path: string;
        try {
            path = reviewLogPath(slug);
        } catch (error) {
            process.stderr.write(`review-log write: ${(error as Error).message}\n`);
            return 1;
        }
        try {
            withFileLock(reviewFamilyLockPath(slug), "review ledger family write", () => {
                const lockedPath = reviewLogPath(slug);
                if (lockedPath !== path) {
                    throw new Error("current branch changed during review ledger write");
                }
                const commit = currentCommit();
                if (!commit) {
                    throw new Error("cannot resolve current Git commit");
                }
                const ledgers = projectReviewLedgers(slug);
                const records = ledgers.find((ledger) => ledger.path === path)?.records ?? [];
                const canonical = validateCompleteReviewRecord(
                    {
                        ...object,
                        ts: nextReviewTimestamp(ledgers),
                        commit,
                    },
                    "review-log write",
                );
                writeFileAtomic(path, serializeReviewLedger([...records, canonical]));
                projectReviewLedgers(slug);
            });
            return 0;
        } catch (error) {
            process.stderr.write(`review-log write: failed to publish — ${(error as Error).message}\n`);
            return 1;
        }
    }

    if (cmd === "read") {
        try {
            // 具名计划证据跨分支读取而分支审计只读取当前分支
            const records = projectReviewRecords(slug);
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
