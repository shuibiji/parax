#!/usr/bin/env bun
/**
 * @fileoverview 校验并读写项目评审记录
 */

import {randomUUID} from "node:crypto";
import {
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
} from "node:fs";
import {basename, join, resolve} from "node:path";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {checkCaseVisualTargets} from "../lib/case-visual-target.ts";
import {extractReviewReport} from "../lib/plan-artifact.ts";
import {collaborationPaths, paraxStateRoot} from "../lib/project-settings.ts";
import {getConfigValue} from "./parax-config.ts";
import {snapshotDurablePlan} from "./parax-plan.ts";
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
// 单个分支评审台账和批量语义输入的最大字节数
const MAX_REVIEW_TEXT_BYTES = 32 * 1024 * 1024;
// 台账原子写入中断后可能遗留的受管临时文件
const REVIEW_ATOMIC_TEMP = /^[a-z0-9]+(?:-[a-z0-9]+)*-reviews\.jsonl\.([1-9]\d*)\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/i;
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
        optional: ["plan"],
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
        statuses: ["clean", "issues_found"],
    },
    "plan-case": {
        required: ["plan"],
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
        optional: ["plan", "findings"],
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
            "visual_verification", "visual_audit_id",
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
    if (stats.size > MAX_REVIEW_TEXT_BYTES) {
        throw new Error(`${label} exceeds ${MAX_REVIEW_TEXT_BYTES} bytes: ${path}`);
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
 * 严格读取评审台账机制使用的文本文件
 * @param path 文件路径
 * @param label 错误标签
 * @returns 经过字节合同校验的文本
 */
function readStrictText(path: string, label: string): string {
    const text = readReviewText(path, label);
    if (text.includes("\0") || text.includes("\r")) {
        throw new Error(`${label} must use LF text without NUL: ${path}`);
    }
    return text;
}

/**
 * 清理当前项目中可确认已中断的台账原子临时文件
 * @param directory 当前项目产物目录
 */
function cleanupReviewAtomicTemps(directory: string): void {
    for (const name of readdirSync(directory)) {
        const match = REVIEW_ATOMIC_TEMP.exec(name);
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
        || type === "plan-case-review"
        || type === "plan-case"
    ) {
        return validPlan
            ? ""
            : "planning review record requires a valid plan basename in canonical *-plan-YYYYMMDD-HHMMSS.md format";
    }
    if (type === "outside-voice") {
        if (["plan-review", "plan-eng-review", "plan-case-review"].includes(String(record["phase"]))) {
            return validPlan
                ? ""
                : `${record["phase"]} outside-voice record requires a valid plan basename`;
        }
        return hasPlan
            ? "branch-scoped outside-voice record must not carry a plan"
            : "";
    }
    if (type === "review" || type === "ship") {
        return plan === "none" || validPlan
            ? ""
            : `${type} record requires a canonical plan basename or none`;
    }
    if (type === "design-review" || type === "qa" || type === "design-outside-voices") {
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
 * 评审写入后返回的严格状态
 */
interface ReviewWriteResult {
    ledgerPath: string;
    records: Record<string, unknown>[];
}

/**
 * 严格读取项目全部分支评审台账
 * @param slug 项目标识
 * @returns 已验证分支台账
 */
function projectReviewLedgers(slug: string): ReviewLedgerFile[] {
    const dir = reviewDir(slug);
    let stats;
    try {
        stats = lstatSync(dir);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return [];
        }
        throw new Error(`review ledger directory is unreadable: ${dir}`);
    }
    if (!stats.isDirectory()) {
        throw new Error(`review ledger directory must be a directory: ${dir}`);
    }
    cleanupReviewAtomicTemps(dir);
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
 * 只读取当前分支账本里的评审记录
 * @param slug 项目标识
 * @returns 当前分支的评审记录
 */
function branchReviewRecords(slug: string): Record<string, unknown>[] {
    const current = reviewLogPath(slug);
    return withFileLock(
        reviewFamilyLockPath(slug),
        "review ledger family read",
        () => readReviewLedger(current),
    );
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
export const REVIEW_LOG_SUBCOMMANDS = [
    "write",
    "write-plan-review",
    "write-plan-design-review",
    "write-design-outside-voices",
    "write-autoplan",
    "read-plan-case",
    "write-plan-case",
    "dashboard",
    "render-report",
    "read",
] as const;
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

    for (const field of COUNT_FIELDS) {
        if (
            record[field] !== undefined
            && (!Number.isInteger(record[field]) || (record[field] as number) < 0)
        ) {
            return `${field} must be a non-negative integer`;
        }
    }
    for (const field of ["initial_score", "overall_score"]) {
        if (record[field] !== undefined && (!Number.isInteger(record[field]) || (record[field] as number) < 0 || (record[field] as number) > 10)) {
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
    for (const field of [
        "audit_id", "report_path", "version", "visual_audit_id",
    ]) {
        const value = record[field];
        if (value !== undefined && (typeof value !== "string" || value.trim() === "")) {
            return `${field} must be a non-empty string`;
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
            ["plan-review", "plan-eng-review", "plan-case-review", "plan-case"],
        );
        if (error) {
            return error;
        }
    }
    if (type === "outside-voice") {
        const planningReview = ["plan-review", "plan-eng-review", "plan-case-review"].includes(String(record["phase"]));
        const hasPlan = Object.hasOwn(record, "plan");
        const hasFindings = Object.hasOwn(record, "findings");
        if (planningReview && (!hasPlan || !hasFindings)) {
            return `${record["phase"]} outside-voice record requires plan and findings`;
        }
        if (!planningReview && (hasPlan || hasFindings)) {
            return "branch-scoped outside-voice record must not carry plan or findings";
        }
        if (planningReview && record["source"] === "unavailable") {
            return `${record["phase"]} outside-voice record cannot persist unavailable source`;
        }
        if (["plan-review", "plan-eng-review"].includes(String(record["phase"])) && record["source"] === "codex+subagent") {
            return `${record["phase"]} outside-voice record requires a single source`;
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
        const modes = type === "plan-review"
            ? [
                "SCOPE_EXPANSION",
                "SELECTIVE_EXPANSION",
                "HOLD_SCOPE",
                "SCOPE_REDUCTION",
            ]
            : type === "plan-eng-review"
                ? ["FULL_REVIEW", "SCOPE_REDUCED"]
                : ["full", "quick", "deep", "diff-aware", "regression"];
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
    return casesShapeError(record)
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
    if (
        type === "codex-review"
        || type === "design-review-lite"
        || (type === "outside-voice" && ["plan-review", "plan-eng-review", "plan-case-review"].includes(String(record["phase"])))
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
 * 按类型固定字段顺序整理评审记录
 * @param record 已校验评审记录
 * @returns 规范评审记录
 */
function canonicalReviewRecord(record: Record<string, unknown>): Record<string, unknown> {
    const type = record["type"] as string;
    const contract = type === "plan-design-review" && record["via"] === "autoplan"
        ? AUTOPLAN_DESIGN_REVIEW_CONTRACT
        : REVIEW_CONTRACTS[type]!;
    const fields = (type === "plan-design-review" && record["via"] !== "autoplan") || type === "design-outside-voices"
        ? ["type", "ts", "status", ...contract.required, ...(contract.optional ?? []), "commit"]
        : type === "outside-voice" && ["plan-review", "plan-eng-review", "plan-case-review"].includes(String(record["phase"]))
        ? [
            ...COMMON_REVIEW_FIELDS,
            "plan", "phase", "source", "findings",
            "consensus_confirmed", "consensus_disagree",
        ]
        : [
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
    const text = readStrictText(path, "review ledger");
    if (
        text.length === 0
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
    | {ok: true; value: {
        cmd: ReviewLogSubcommand;
        inputPath?: string;
        planPath?: string;
        branchOnly?: boolean;
        crossModel?: string;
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
    if (rawCmd === "write-autoplan" || rawCmd === "write-plan-case") {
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
                planPath: resolve(args[0]!),
                inputPath: resolve(args[1]!),
            },
        };
    }
    if (rawCmd === "write-design-outside-voices" && args.length === 0) {
        return {ok: true, value: {cmd: rawCmd}};
    }
    if (rawCmd === "render-report" && args.length === 3 && args[0] !== "" && args[1] === "--cross-model") {
        if (/[\r\n]/.test(args[2]!)) {
            return {ok: false, error: "render-report --cross-model must be one line"};
        }
        return {
            ok: true,
            value: {cmd: rawCmd, planPath: resolve(args[0]!), crossModel: args[2]!.trim()},
        };
    }
    if (
        rawCmd === "read-plan-case"
        || rawCmd === "write-plan-review"
        || rawCmd === "write-plan-design-review"
        || rawCmd === "write-design-outside-voices"
        || rawCmd === "dashboard"
        || rawCmd === "render-report"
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
                planPath: resolve(args[0]!),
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
    validateCompleteReviewRecord(
        {...value, ts: "1970-01-01T00:00:00.000Z", commit: "abcdef0"},
        source,
    );
    return value;
}

/**
 * 校验语义输入对象的固定字段和物理顺序
 * @param value 待校验值
 * @param fields 固定字段顺序
 * @param label 错误标签
 * @returns 经过收窄的对象
 */
function strictInputObject(
    value: unknown,
    fields: readonly string[],
    label: string,
): Record<string, unknown> {
    if (!isRecord(value) || Object.keys(value).join(",") !== fields.join(",")) {
        throw new Error(`${label} fields must appear exactly in this order: ${fields.join(", ")}`);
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
    if (bytes.length > MAX_REVIEW_TEXT_BYTES) {
        throw new Error(`Plan Review input exceeds ${MAX_REVIEW_TEXT_BYTES} bytes`);
    }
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
    for (const field of fields.filter((field) => field !== "mode")) {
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
        ["subagent-only", "codex-only"],
    );
    if (sourceError) {
        throw new Error(`Plan Review input outsideVoice ${sourceError}`);
    }
    for (const field of outsideVoiceFields.filter((field) => field !== "source")) {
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
    if (bytes.length > MAX_REVIEW_TEXT_BYTES) {
        throw new Error(`${type} input exceeds ${MAX_REVIEW_TEXT_BYTES} bytes`);
    }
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
        phase: "plan-eng-review",
        via: "autoplan",
        consensus_confirmed: engineeringReviewVoice["consensusConfirmed"],
        consensus_disagree: engineeringReviewVoice["consensusDisagree"],
    });
    return records;
}

interface BoundReviewPlan {
    planPath: string;
    planBasename: string;
    approvedMockupPaths: string[];
    caseReport: string | null;
    body: string;
}

/**
 * 从完整计划快照提取评审记录需要的内容
 * @param rawPlanPath 正式计划路径
 * @returns 规范计划状态
 */
function validateReviewPlan(rawPlanPath: string): BoundReviewPlan {
    const snapshot = snapshotDurablePlan(rawPlanPath);
    return {
        planPath: snapshot.planPath,
        planBasename: basename(snapshot.planPath),
        approvedMockupPaths: snapshot.approvedMockups.map((mockup) => mockup.path),
        caseReport: snapshot.caseReport,
        body: snapshot.body,
    };
}

// Dashboard 和 Report 采用的评审有效期
const REVIEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 读取当前计划可消费的严格评审记录
 * @param slug 项目标识
 * @param planBasename 当前计划文件名
 * @returns 当前分支记录和匹配计划记录
 */
function recordsForPlan(slug: string, planBasename: string): Record<string, unknown>[] {
    return projectReviewRecords(slug).filter((record) => record["plan"] === planBasename);
}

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
    const result = Bun.spawnSync(
        ["git", "rev-list", "--count", `${String(commit)}..HEAD`],
        {cwd: repositoryRoot(), stdout: "pipe", stderr: "pipe"},
    );
    const count = result.exitCode === 0 ? result.stdout.toString().trim() : "";
    if (!/^\d+$/.test(count)) {
        throw new Error("REVIEW_DASHBOARD: CANNOT_CHECK_COMMIT_DRIFT");
    }
    return `${count} commits`;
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
            ? ` (${String(latest["source"])}; ${String(latest["findings"])} findings; ${String(latest["consensus_confirmed"])} confirmed; ${String(latest["consensus_disagree"])} disagree)`
            : "";
        const design = type === "plan-design-review" && latest !== null && latest["via"] !== "autoplan"
            ? `; score ${latest["initial_score"]} → ${latest["overall_score"]}; ${latest["unresolved"]} unresolved; ${latest["decisions_made"]} decisions`
            : "";
        const caseReview = type === "plan-case-review" && latest !== null
            ? `; ${latest["issues_found"]} issues; ${latest["unresolved"]} unresolved`
            : "";
        const via = latest?.["via"] ? ` (via /${String(latest["via"])})` : "";
        const status = latest === null
            ? "not run"
            : `${String(latest["status"])}${outside}${design}${caseReview}${via}`;
        lines.push(
            `| ${label} | ${matching.length} | ${latest ? reviewDisplayTime(latest["ts"]) : "—"} | ${status} | ${latest ? reviewCommitDrift(latest["commit"], head) : "—"} |`,
        );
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
    return `| ${label} | ${trigger} | ${why} | ${records.length} | ${latest["status"]} | ${findings(latest)}${reference ? ` · ${reference}` : ""} |`;
}

/**
 * 读取当前计划的独立 CASE 链接
 * @param plan 已严格读取的计划
 * @param slug 项目标识
 * @returns 实际产物的 Markdown 链接或空值
 */
function reviewCaseLink(plan: BoundReviewPlan, slug: string): string {
    // 只替换规范文件名末尾的产物类型
    const caseName = plan.planBasename.replace(/-plan-(\d{8}-\d{6}\.md)$/, "-case-$1");
    const path = join(paraxStateRoot(), "projects", slug, caseName);
    const rows = (extractReviewReport(plan.body) ?? "").split("\n").filter((line) => /^\|\s*Plan Case Review\s*\|/.test(line));
    const links = rows.flatMap((row) => [...row.matchAll(/\[[^\]]+\]\((?:<([^>]+)>|([^\s)]+))\)/g)]
        .map((match) => match[1] ?? match[2]));
    if (links.some((link) => link !== path)) {
        throw new Error("Plan Case Review link does not match the selected Plan CASE path");
    }
    if (!lstatSync(path, {throwIfNoEntry: false})) {
        if (links.length > 0) {
            throw new Error(`referenced CASE file is missing: ${path}`);
        }
        return "";
    }
    readStrictText(path, "CASE");
    return `[${caseName}](<${path}>)`;
}

/**
 * 生成当前计划的固定评审报告正文
 * @param records 当前计划在有效期内的严格记录
 * @param skipEngReview 是否跳过工程评审要求
 * @param caseLink 当前计划的独立 CASE 链接
 * @param codexReviews 当前分支在有效期内的 Codex 评审记录
 * @param crossModel 模型交入的一行 Claude 与 Codex 发现比对结论，空值不写
 * @returns 不含二级标题的 Markdown 正文
 */
function renderReviewReport(
    records: readonly Record<string, unknown>[],
    skipEngReview: boolean,
    caseLink: string,
    codexReviews: readonly Record<string, unknown>[],
    crossModel: string | undefined,
): string {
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
    const lines = [
        "| Review | Trigger | Why | Runs | Status | Findings |",
        "|--------|---------|-----|------|--------|----------|",
        reportRow(
            "Plan Review",
            "/parax:plan-review",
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
                `${record["findings"]} findings · ${record["consensus_confirmed"]} confirmed · ${record["consensus_disagree"]} disagree`
            ),
        ),
        reportRow(
            "Plan Eng Review",
            "/parax:plan-eng-review",
            "Architecture and tests",
            engineeringReviews,
            (record) => (
                `${record["issues_found"]} issues · ${record["critical_gaps"]} critical gaps`
            ),
        ),
        reportRow(
            "Plan Design Review",
            "/parax:plan-design-review",
            "UI and UX gaps",
            designReviews,
            (record) => record["via"] === "autoplan"
                ? `${record["issues_found"]} issues`
                : `score: ${record["initial_score"]}/10 → ${record["overall_score"]}/10, ${record["decisions_made"]} decisions`,
        ),
        reportRow(
            "Plan Case Review",
            "/parax:plan-case-review",
            "Confirmed business scenarios",
            caseReviews,
            (record) => `${record["issues_found"]} issues · ${record["unresolved"]} unresolved`,
            caseLink,
        ),
        reportRow(
            "Codex Review",
            "/parax:codex review",
            "Independent second opinion, this branch",
            codexReviews,
            (record) => `${record["findings"]} findings · ${record["findings_fixed"]}/${record["findings"]} fixed · gate ${record["gate"]}`,
        ),
        "",
    ];
    if (latestCodex !== null) {
        lines.push(
            `**CODEX:** this branch · gate ${latestCodex["gate"]} · ${latestCodex["findings"]} findings · ${latestCodex["findings_fixed"]}/${latestCodex["findings"]} fixed`,
            "",
        );
    }
    if (crossModel) {
        lines.push(`**CROSS-MODEL:** ${crossModel}`, "");
    }
    const verdict: string[] = [];
    for (const [label, record] of [
        ["Plan Review", latestPlan],
        ["Plan Design Review", latestDesign],
        ["Plan Case Review", latestCase],
        ["Plan Eng Review", latestEngineering],
    ] as const) {
        if (record?.["status"] === "clean") {
            verdict.push(`${label} clean`);
        }
    }
    if (latestEngineering?.["status"] !== "clean" && !skipEngReview) {
        verdict.push("eng review required");
    }
    lines.push(
        `**VERDICT:** ${verdict.join("; ") || "No clean reviews"}`,
        `**MODE:** ${latestPlan?.["mode"] ?? "not run"}`,
        `**SCOPE:** proposed ${latestPlan?.["scope_proposed"] ?? 0} · accepted ${latestPlan?.["scope_accepted"] ?? 0} · deferred ${latestPlan?.["scope_deferred"] ?? 0}`,
        "",
    );
    const unresolved = [latestPlan, latestDesign, latestCase, latestEngineering]
        .reduce((sum, record) => sum + Number(record?.["unresolved"] ?? 0), 0);
    lines.push(unresolved === 0
        ? "NO UNRESOLVED DECISIONS"
        : `UNRESOLVED DECISIONS: ${unresolved}`);
    return `${lines.join("\n")}\n`;
}

/**
 * 将固定评审报告写入私有临时文件
 * @param content 固定报告正文
 * @returns 临时报告路径
 */
function writeReviewReportTemp(content: string): string {
    const directory = join(paraxStateRoot(), "tmp");
    mkdirSync(directory, {recursive: true});
    const path = join(directory, `review-report-${process.pid}-${randomUUID()}.md`);
    writeFileAtomic(path, content, 0o600);
    if (readStrictText(path, "Review Report") !== content) {
        throw new Error("REVIEW_REPORT: STRICT_READBACK_MISMATCH");
    }
    return path;
}

/**
 * 校验已发布计划中的 CASE 正文和视觉目标
 * @param plan 规范计划状态
 */
function assertPublishedPlanCase(plan: BoundReviewPlan): void {
    if (plan.caseReport === null) {
        throw new Error("PLAN_CASE: MISSING_CASE_REPORT");
    }
    const problems = checkCaseVisualTargets(plan.caseReport, plan.approvedMockupPaths)
        .map((problem) => `INVALID_CASE_VISUAL_TARGET: ${problem}`);
    if (problems.length > 0) {
        throw new Error(problems.join("\n"));
    }
}

interface PlanCaseReviewState {
    state: "absent" | "ready" | "unresolved";
    olderThanSevenDays: boolean;
    record: Record<string, unknown> | null;
}

/**
 * 返回指定计划和类型的最新严格评审记录
 * @param records 已严格解析的全部记录
 * @param planBasename 计划文件名
 * @param type 评审类型
 * @returns 最新匹配记录或空值
 */
function latestPlanReviewRecord(
    records: readonly Record<string, unknown>[],
    planBasename: string,
    type: "plan-review" | "plan-eng-review",
): Record<string, unknown> | null {
    return records
        .filter((record) => record["type"] === type && record["plan"] === planBasename)
        .sort((left, right) => String(left["ts"]).localeCompare(String(right["ts"])))
        .at(-1) ?? null;
}

/**
 * 将最新规划评审记录归类为固定就绪状态
 * @param record 最新评审记录
 * @returns 就绪状态和严格记录
 */
function planCaseReviewState(record: Record<string, unknown> | null): PlanCaseReviewState {
    if (record === null) {
        return {state: "absent", olderThanSevenDays: false, record: null};
    }
    const state = record["status"] === "clean" ? "ready" : "unresolved";
    return {
        state,
        olderThanSevenDays: Date.now() - Date.parse(String(record["ts"])) > 7 * 24 * 60 * 60 * 1000,
        record,
    };
}

/**
 * 计算最新评审提交落后当前提交的数量
 * @param commit 评审记录提交编号
 * @returns 提交差数量
 */
function commitsSinceReview(commit: string): number {
    const result = Bun.spawnSync(["git", "rev-list", "--count", `${commit}..HEAD`], {
        cwd: repositoryRoot(),
        stdout: "pipe",
        stderr: "pipe",
    });
    const count = result.exitCode === 0 ? result.stdout.toString().trim() : "";
    if (!/^\d+$/.test(count)) {
        throw new Error("PLAN_CASE: CANNOT_CHECK_REVIEW_COMMIT");
    }
    return Number(count);
}

/**
 * 严格读取 Plan Case 使用的规划评审状态
 * @param slug 项目标识
 * @param plan 规范计划状态
 * @returns 固定字段顺序的评审状态
 */
function readPlanCaseState(
    slug: string,
    plan: BoundReviewPlan,
): Record<string, unknown> {
    const records = readProjectReviewLedgers(slug).flatMap((ledger) => ledger.records);
    const planReview = latestPlanReviewRecord(records, plan.planBasename, "plan-review");
    const engineeringReview = latestPlanReviewRecord(
        records,
        plan.planBasename,
        "plan-eng-review",
    );
    const newestReview = [planReview, engineeringReview]
        .filter((record): record is Record<string, unknown> => record !== null)
        .sort((left, right) => String(left["ts"]).localeCompare(String(right["ts"])))
        .at(-1) ?? null;
    return {
        planPath: plan.planPath,
        planBasename: plan.planBasename,
        planReview: planCaseReviewState(planReview),
        engineeringReview: planCaseReviewState(engineeringReview),
        newestReview: newestReview === null
            ? null
            : {
                ts: newestReview["ts"],
                commit: newestReview["commit"],
                commitsSince: commitsSinceReview(String(newestReview["commit"])),
            },
    };
}

/**
 * 严格读取 Plan Case 完成记录的语义输入
 * @param path 临时 JSON 输入路径
 * @returns 外部复核语义值
 */
function readPlanCaseWriteInput(path: string): Record<string, unknown> {
    const text = readReviewText(path, "Plan Case review input");
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new Error("Plan Case review input must be valid JSON");
    }
    const root = strictInputObject(
        parsed,
        ["source", "consensusConfirmed", "consensusDisagree"],
        "Plan Case review input",
    );
    return root;
}

/**
 * 读取旧版单条标准输入
 * @returns 一条评审语义记录
 */
function readReviewStdin(): Record<string, unknown> {
    const bytes = readFileSync(0);
    if (bytes.length > MAX_REVIEW_TEXT_BYTES) {
        throw new Error(`review-log write: input exceeds ${MAX_REVIEW_TEXT_BYTES} bytes`);
    }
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
 * 生成忽略事件时间的评审记录身份
 * @param record 已规范化的完整记录
 * @returns 可用于精确重跑去重的身份
 */
function reviewSemanticIdentity(record: Record<string, unknown>): string {
    return JSON.stringify(Object.fromEntries(
        Object.entries(record).filter(([field]) => field !== "ts"),
    ));
}

/**
 * 原子追加一批评审记录并去重精确重跑
 * @param slug 项目标识
 * @param inputs 调用方提供的语义记录
 * @param dedupeExact 是否去重同一批量发布的精确重跑
 * @returns 台账路径和本次请求对应的严格记录
 */
function writeReviewRecords(
    slug: string,
    inputs: readonly Record<string, unknown>[],
    dedupeExact: boolean,
): ReviewWriteResult {
    const path = reviewLogPath(slug);
    return withFileLock(reviewFamilyLockPath(slug), "review ledger family write", () => {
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
        const history = freshReviewRecords(ledgers.flatMap((ledger) => (
            ledger.records.filter((record) => ledger.path === path || isPlanBound(record))
        )));
        const requestedIdentities: string[] = [];
        const firstTimestamp = Date.parse(nextReviewTimestamp(ledgers));
        const additions: Record<string, unknown>[] = [];
        for (const input of inputs) {
            const canonical = validateCompleteReviewRecord(
                {
                    ...input,
                    ts: new Date(firstTimestamp + additions.length).toISOString(),
                    commit,
                },
                "review-log write",
            );
            const identity = reviewSemanticIdentity(canonical);
            requestedIdentities.push(identity);
            const latest = dedupeExact ? latestReviewRecord(history.filter((record) => (
                record["type"] === canonical["type"]
                && record["plan"] === canonical["plan"]
                && record["phase"] === canonical["phase"]
            ))) : null;
            if (
                latest === null
                || !records.includes(latest)
                || reviewSemanticIdentity(latest) !== identity
            ) {
                additions.push(canonical);
            }
        }
        let persisted = records;
        if (additions.length > 0) {
            let mode = 0o600;
            if (existsSync(path)) {
                const stats = lstatSync(path);
                if (!stats.isFile()) {
                    throw new Error(`review ledger must be a regular file: ${path}`);
                }
                mode = stats.mode & 0o777;
            }
            const content = serializeReviewLedger([...records, ...additions]);
            writeFileAtomic(path, content, mode);
            persisted = readReviewLedger(path);
            if (serializeReviewLedger(persisted) !== content) {
                throw new Error("review ledger strict readback mismatch");
            }
            projectReviewLedgers(slug);
        }
        const selected = requestedIdentities.map((identity) => {
            const record = [...persisted].reverse().find((candidate) => (
                reviewSemanticIdentity(candidate) === identity
            ));
            if (!record) {
                throw new Error("review ledger could not recover the requested strict record");
            }
            return record;
        });
        return {ledgerPath: path, records: selected};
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
    const slug = deriveSlug();

    if (cmd === "write-plan-design-review" || cmd === "write-design-outside-voices") {
        try {
            const type = cmd === "write-plan-design-review" ? "plan-design-review" : "design-outside-voices";
            const input = readDesignReviewInput(type);
            const status = type === "plan-design-review"
                ? (input["overall_score"] as number) >= 8 && input["unresolved"] === 0 ? "clean" : "issues_open"
                : input["status"];
            const record = {type, ...input, status};
            const planPath = parsed.value.planPath;
            const written = planPath === undefined
                ? writeReviewRecords(slug, [record], false)
                : withFileLock(planPath, `${type} ledger`, () => {
                    const plan = validateReviewPlan(planPath);
                    return writeReviewRecords(slug, [{...record, plan: plan.planBasename}], false);
                });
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
            const written = withFileLock(
                parsed.value.planPath!,
                "standalone Plan Review ledger",
                () => {
                    const plan = validateReviewPlan(parsed.value.planPath!);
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
                            source: input.outsideVoice["source"],
                            findings: input.outsideVoice["findings"],
                            consensus_confirmed: input.outsideVoice["consensus_confirmed"],
                            consensus_disagree: input.outsideVoice["consensus_disagree"],
                        });
                    }
                    return writeReviewRecords(slug, records, true);
                },
            );
            process.stdout.write(`${JSON.stringify(written)}\n`);
            return 0;
        } catch (error) {
            process.stderr.write(`review-log ${cmd}: ${(error as Error).message}\n`);
            return 1;
        }
    }

    if (cmd === "dashboard" || cmd === "render-report") {
        try {
            const output = withFileLock(
                parsed.value.planPath!,
                `Plan Review ${cmd}`,
                () => {
                    const plan = validateReviewPlan(parsed.value.planPath!);
                    const records = freshReviewRecords(recordsForPlan(slug, plan.planBasename));
                    const skipEngReview = getConfigValue("skip_eng_review") === "true";
                    const dashboard = renderReviewDashboard(records, skipEngReview);
                    if (cmd === "dashboard") {
                        return dashboard;
                    }
                    // Codex 评审记录不绑定计划，只取当前分支的
                    const codexReviews = freshReviewRecords(branchReviewRecords(slug))
                        .filter((record) => record["type"] === "codex-review");
                    const reportPath = writeReviewReportTemp(renderReviewReport(
                        records, skipEngReview, reviewCaseLink(plan, slug), codexReviews, parsed.value.crossModel,
                    ));
                    return `${JSON.stringify({dashboard, reportPath})}\n`;
                },
            );
            process.stdout.write(output);
            return 0;
        } catch (error) {
            process.stderr.write(`review-log ${cmd}: ${(error as Error).message}\n`);
            return 1;
        }
    }

    if (cmd === "read-plan-case") {
        try {
            const state = withFileLock(
                parsed.value.planPath!,
                "Plan Case review readiness",
                () => {
                    const plan = validateReviewPlan(parsed.value.planPath!);
                    return readPlanCaseState(slug, plan);
                },
            );
            process.stdout.write(`${JSON.stringify(state)}\n`);
            return 0;
        } catch (error) {
            process.stderr.write(`review-log ${cmd}: ${(error as Error).message}\n`);
            return 1;
        }
    }

    if (cmd === "write" || cmd === "write-autoplan" || cmd === "write-plan-case") {
        try {
            let written: ReviewWriteResult;
            if (cmd === "write") {
                written = writeReviewRecords(slug, [readReviewStdin()], false);
            } else if (cmd === "write-autoplan") {
                written = withFileLock(
                    parsed.value.planPath!,
                    "Autoplan final Plan review ledger",
                    () => {
                        const plan = validateReviewPlan(parsed.value.planPath!);
                        const inputs = readAutoplanReviewInput(parsed.value.inputPath!)
                            .map((record) => record["type"] === "autoplan-voices"
                                ? record
                                : {...record, plan: plan.planBasename});
                        return writeReviewRecords(slug, inputs, true);
                    },
                );
            } else {
                written = withFileLock(
                    parsed.value.planPath!,
                    "Plan Case final review ledger",
                    () => {
                        const plan = validateReviewPlan(parsed.value.planPath!);
                        assertPublishedPlanCase(plan);
                        const input = readPlanCaseWriteInput(parsed.value.inputPath!);
                        return writeReviewRecords(slug, [{
                            type: "plan-case",
                            status: "clean",
                            plan: plan.planBasename,
                        }, {
                            type: "outside-voice",
                            status: "clean",
                            source: input["source"],
                            phase: "plan-case",
                            consensus_confirmed: input["consensusConfirmed"],
                            consensus_disagree: input["consensusDisagree"],
                        }], true);
                    },
                );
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
            const records = parsed.value.branchOnly ? branchReviewRecords(slug) : projectReviewRecords(slug);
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
