#!/usr/bin/env bun
/**
 * @fileoverview 校验并读写项目评审记录
 */

import {existsSync,readFileSync,readdirSync} from "node:fs";
import {basename,join,resolve} from "node:path";

import {appendJsonl,readJsonl} from "../lib/jsonl-store.ts";
import {collaborationPaths,resolveArtifactScope} from "../lib/project-settings.ts";
import {deriveSlug,sanitizeBranch} from "./parax-slug.ts";

/**
 * 读取经过清理的当前分支名
 * @returns 当前分支名或 unknown
 */
function safeBranch(): string {
    const raw = Bun.spawnSync(["git", "branch", "--show-current"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    const name = raw.stdout?.toString().trim() || "";
    return name ? sanitizeBranch(name) : "unknown";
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
    const root = repositoryRoot();
    const scope = resolveArtifactScope(root,slug);
    return collaborationPaths(root,slug,scope).reviewDir;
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
        && plan !== ""
        && plan !== "none"
        && basename(plan) === plan;

    if (
        type === "plan-review"
        || type === "plan-design-review"
        || type === "plan-eng-review"
    ) {
        return validPlan ? "" : "planning review record requires a valid plan basename";
    }
    if (type === "design-review" || type === "qa") {
        return !hasPlan || validPlan
            ? ""
            : `plan-bound ${type} record requires a valid plan basename`;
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
 * 读取当前分支和所有绑定计划的项目评审记录
 * @param slug 项目标识
 * @returns 可供当前项目消费的评审记录
 */
function projectReviewRecords(slug: string): unknown[] {
    const current = reviewLogPath(slug);
    const dir = reviewDir(slug);
    if (!existsSync(dir)) {
        return [];
    }
    const files = readdirSync(dir)
        .filter((file) => file.endsWith("-reviews.jsonl"))
        .sort()
        .map((file) => join(dir, file));
    const records: unknown[] = [];
    for (const file of files) {
        const includeBranchRows = file === current;
        for (const record of readJsonl(file)) {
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
 * 校验评审发现的跨轮去重字段
 *
 * 只要求 skipped 发现带有可核实的 fingerprint file 和 file_sha
 * @param record 评审记录
 * @returns 校验错误或空值
 */
function findingsShapeError(record: Record<string, unknown>): string {
    const findings = record["findings"];
    if (findings === undefined || typeof findings === "number") {
        return "";
    }
    if (!Array.isArray(findings)) {
        return "findings must be an array (or a count for codex-review records)";
    }
    for (const [index, item] of findings.entries()) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) {
            return `findings[${index}] must be an object`;
        }
        const finding = item as Record<string, unknown>;
        if (finding["action"] !== "skipped") {
            continue;
        }
        // 内容哈希和文件路径共同证明跳过项仍对应当前文件
        for (const key of ["fingerprint", "file", "file_sha"]) {
            const value = finding[key];
            if (typeof value !== "string" || value.trim() === "") {
                return `findings[${index}] has action:"skipped" but no usable \`${key}\` — `
                    + "cross-review dedup needs fingerprint, file and file_sha as non-empty "
                    + "strings, so this entry would be unverifiable and re-raised next round";
            }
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
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(record["run_id"])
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
            text = readFileSync("/dev/stdin", "utf8").trim();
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
        const shapeError = findingsShapeError(record as Record<string, unknown>);
        if (shapeError !== "") {
            process.stderr.write(`review-log write: ${shapeError}\n`);
            return 1;
        }
        const object = record as Record<string, unknown>;
        const qaError = qaShapeError(object);
        if (qaError !== "") {
            process.stderr.write(`review-log write: ${qaError}\n`);
            return 1;
        }
        const planError = reviewPlanError(object);
        if (planError !== "") {
            process.stderr.write(`review-log write: ${planError}\n`);
            return 1;
        }
        try {
            appendJsonl(reviewLogPath(slug), object);
            return 0;
        } catch (error) {
            process.stderr.write(`review-log write: failed to append — ${(error as Error).message}\n`);
            return 1;
        }
    }

    if (cmd === "read") {
        // 具名计划证据跨分支读取而分支审计只读取当前分支
        const records = projectReviewRecords(slug);
        process.stdout.write(JSON.stringify(records));
        process.stdout.write("\n---HEAD---\n");
        const head = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], {
            stdout: "pipe",
            stderr: "pipe",
        });
        process.stdout.write(head.stdout?.toString().trim() || "unknown");
        process.stdout.write("\n");
        return 0;
    }

    return 1;
}

if (import.meta.main) {
    // 设置退出码后等待标准输出完全写出
    process.exitCode = dispatch(process.argv.slice(2));
}
