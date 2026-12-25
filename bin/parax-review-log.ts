#!/usr/bin/env bun
/**
 * @fileoverview 解析评审台账命令并输出执行结果
 */
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {PARAX_ENV, assertAbsoluteStateRoot, deriveSlug} from "../lib/config/settings";
import {
    buildReviewReport, readReviews, writeAutoplanReview, writeDesignReview, writePlanReview, writeReview,
} from "../lib/services/review-log";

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
    const {cmd, inputPath, planPath, branchOnly, review, crossModel, unresolvedItems} = parsed.value;
    try {
        assertAbsoluteStateRoot();
        const slug = deriveSlug(process.cwd(), false);
        let result;
        switch (cmd) {
            case "write":
                result = writeReview(slug, readFileSync(0));
                break;
            case "write-plan-review":
                result = writePlanReview(slug, planPath!, readFileSync(0));
                break;
            case "write-plan-design-review":
            case "write-design-outside-voices": {
                const type = cmd === "write-plan-design-review" ? "plan-design-review" : "design-outside-voices";
                result = writeDesignReview(slug, type, readFileSync(0), planPath);
                break;
            }
            case "write-autoplan":
                result = writeAutoplanReview(slug, planPath!, inputPath!);
                break;
            case "render-report":
                // 让计划读取器沿用本次命令已解析的项目代号
                process.env[PARAX_ENV.PROJECT_SLUG] = slug;
                result = buildReviewReport(slug, planPath!, review!, crossModel, unresolvedItems!);
                break;
            case "read": {
                const {records, head} = readReviews(slug, branchOnly);
                process.stdout.write(JSON.stringify(records));
                process.stdout.write("\n---HEAD---\n");
                process.stdout.write(`${head}\n`);
                return 0;
            }
        }
        process.stdout.write(`${JSON.stringify(result)}\n`);
        return 0;
    } catch (error) {
        process.stderr.write(`review-log ${cmd}: ${(error as Error).message}\n`);
        return 1;
    }
}

if (import.meta.main) {
    // 设置退出码后等待标准输出完全写出
    process.exitCode = dispatch(process.argv.slice(2));
}
