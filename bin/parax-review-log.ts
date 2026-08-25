#!/usr/bin/env bun
/**
 * @fileoverview 评审记录读写薄壳。
 * write: 从 stdin 读 JSON,验 JSON.parse 后追加到 {branch}-reviews.jsonl。
 * read: 读取当前分支记录、所有分支中绑定计划的记录，以及当前 HEAD。
 */
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {basename, join} from "node:path";
import {appendJsonl, expandTilde, readJsonl} from "../lib/jsonl-store.ts";
import {projectDir, sanitizeBranch, deriveSlug} from "./parax-slug.ts";

/** 分支消毒:获取当前分支并过 sanitize,失败回退 unknown。 */
function safeBranch(): string {
    const raw = Bun.spawnSync(["git", "branch", "--show-current"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    const name = raw.stdout?.toString().trim() || "";
    return name ? sanitizeBranch(name) : "unknown";
}

/** 评审记录文件路径。 */
function reviewLogPath(slug: string): string {
    const dir = projectDir(slug);
    const branch = safeBranch();
    return `${dir}/${branch}-reviews.jsonl`;
}

/** Validate Plan ownership for planning and Design review records. */
function reviewPlanError(record: Record<string, unknown>): string {
    const type = record["type"];
    const hasPlan = Object.hasOwn(record, "plan");
    const plan = record["plan"];
    const validPlan = typeof plan === "string" && plan !== "" && plan !== "none"
        && basename(plan) === plan;

    if (
        type === "plan-review" ||
        type === "plan-design-review" ||
        type === "plan-eng-review"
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

function isPlanBound(record: unknown): boolean {
    if (typeof record !== "object" || record === null || Array.isArray(record)) {
        return false;
    }
    const plan = (record as Record<string, unknown>)["plan"];
    return typeof plan === "string" && plan !== "" && plan !== "none";
}

/** 读取当前分支审计记录，以及项目中所有绑定具名计划的记录。 */
function projectReviewRecords(slug: string): unknown[] {
    const current = expandTilde(reviewLogPath(slug));
    const dir = expandTilde(projectDir(slug));
    if (!existsSync(dir)) { return []; }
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

/** CLI 接受的子命令。进门先按它挡一道,所以这张表就是运行时契约本身:表里没有的
 *  一律进不来,谁再往下加一个分支也到不了。校验 skill 散文写的调用时直接 import 它。 */
export const REVIEW_LOG_SUBCOMMANDS = ["write", "read"] as const;
type ReviewLogSubcommand = (typeof REVIEW_LOG_SUBCOMMANDS)[number];

/**
 * findings 里的 skipped 条目形状。跨轮去重只收 `action:"skipped"` 且 fingerprint 与
 * file 都非空的条目(scripts/resolvers/gen-review-cross-dedup.ts),少一个就被静默丢掉 ——
 * 用户说过"不用管"的问题下一轮会再冒出来,而且没有任何报错。散文里写了"这几项不是
 * 可选的"拦不住,判据得落在真正写盘这一步。
 *
 * **拦过头比不拦更糟**:拒掉整条记录会让 /ship 的放行判断读不到这次评审。所以只拦
 * "写了等于没写"的那一种:
 *  - 没有 findings / 空数组 / findings 是数字(codex-review 的计数) → 放行
 *  - fixed / auto-fixed 缺字段 → 放行,去重根本不读它们
 * 返回空串表示没问题。
 */
function findingsShapeError(record: Record<string, unknown>): string {
    const f = record["findings"];
    if (f === undefined || typeof f === "number") {
        return "";
    }
    if (!Array.isArray(f)) {
        return "findings must be an array (or a count for codex-review records)";
    }
    for (const [i, item] of f.entries()) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) {
            return `findings[${i}] must be an object`;
        }
        const e = item as Record<string, unknown>;
        if (e["action"] !== "skipped") {
            continue;
        }
        // file_sha 与 file 同样承重:去重比的是内容(git hash-object),缺了它这条 skip
        // 永远无法核实,下一轮只能 fail open 重新报 —— 等于这次跳过白记。
        for (const key of ["fingerprint", "file", "file_sha"]) {
            const v = e[key];
            if (typeof v !== "string" || v.trim() === "") {
                return `findings[${i}] has action:"skipped" but no usable \`${key}\` — ` +
                    "cross-review dedup needs fingerprint, file and file_sha as non-empty " +
                    "strings, so this entry would be unverifiable and re-raised next round";
            }
        }
    }
    return "";
}

function qaShapeError(record: Record<string, unknown>): string {
    if (record["type"] !== "qa") { return ""; }
    if (!(["qa", "qa-only"] as const).includes(record["owner"] as "qa" | "qa-only")) {
        return "QA record owner must be qa or qa-only";
    }
    if (typeof record["run_id"] !== "string"
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(record["run_id"])) {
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

export type ReviewLogArgvParseResult =
    | {ok: true; value: {cmd: ReviewLogSubcommand}}
    | {ok: false; error: string};

export function parseReviewLogArgv(argv: readonly string[]): ReviewLogArgvParseResult {
    const [rawCmd = "", ...args] = argv;
    if (!(REVIEW_LOG_SUBCOMMANDS as readonly string[]).includes(rawCmd)) {
        return {ok: false, error: `unknown subcommand (${REVIEW_LOG_SUBCOMMANDS.join(" | ")})`};
    }
    if (args.length > 0) {
        return {ok: false, error: `unexpected positional argument "${args[0]}" — slug is auto-derived, JSON goes to stdin (write) or no args (read)`};
    }
    return {ok: true, value: {cmd: rawCmd as ReviewLogSubcommand}};
}

function dispatch(argv: readonly string[]): number {
    const parsed = parseReviewLogArgv(argv);
    if (!parsed.ok) {
        process.stderr.write(`review-log: ${parsed.error}\n`);
        return 1;
    }
    const cmd = parsed.value.cmd;
    const slug = deriveSlug();

    if (cmd === "write") {
        // stdin 读 JSON,验合法性后追加。先验后落,不裸 echo。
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
        // 解析与写盘分开 catch:合在一起时磁盘不可写/建目录失败会被误报成"非法 JSON",
        // 排障方向全错。
        let record: unknown;
        try {
            record = JSON.parse(text);
        } catch (e) {
            process.stderr.write(`review-log write: invalid JSON — ${(e as Error).message}\n`);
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
        } catch (e) {
            process.stderr.write(`review-log write: failed to append — ${(e as Error).message}\n`);
            return 1;
        }
    }

    if (cmd === "read") {
        // 绑定计划的证据跨分支跟随计划，仅属于分支的审计记录不会。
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
    // exitCode 而非 exit():read 的输出可超过管道缓冲(64KB+),process.exit 会在
    // stdout 排空前杀掉进程,下游拿到截断的 JSON(实测 1 万条记录截在 164KB)。
    process.exitCode = dispatch(process.argv.slice(2));
}
