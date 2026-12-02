#!/usr/bin/env bun
/**
 * @fileoverview 选择并比较两次付费评测记录
 */

import {existsSync, readFileSync} from "node:fs";
import {isAbsolute, join} from "node:path";
import {
    compareRuns,
    evalDir,
    formatComparison,
    type EvalResult,
} from "../test/helpers/eval-store.ts";
import {loadRuns} from "./eval-list.ts";

/**
 * 将用户路径解析为实际评测文件
 * @param dir 评测记录目录
 * @param given 用户提供的路径
 * @returns 绝对文件路径
 */
export function resolveEvalPath(dir: string, given: string): string {
    return isAbsolute(given) ? given : join(dir, given);
}

/**
 * 根据参数选择需要比较的两次评测
 *
 * 单参和无参都在同一档位内按时间寻找早于目标记录的前一次评测，优先匹配同分支
 * @param dir 评测记录目录
 * @param argv 命令行参数
 * @returns 前后评测文件或空值
 */
export function pickPair(dir: string, argv: readonly string[]): {before: string; after: string} | null {
    if (argv.length >= 2) {
        return {before: resolveEvalPath(dir, argv[0]!), after: resolveEvalPath(dir, argv[1]!)};
    }
    const runs = loadRuns(dir);
    let after: string;
    let tier: string | undefined;
    let branch: string | undefined;
    let timestamp: string;
    if (argv.length === 1) {
        after = resolveEvalPath(dir, argv[0]!);
        if (!existsSync(after)) {
            return null;
        }
        const target = JSON.parse(readFileSync(after, "utf8")) as EvalResult;
        tier = target.tier;
        branch = target.branch;
        timestamp = target.timestamp ?? "";
    } else {
        const latest = runs[0];
        if (!latest) {
            return null;
        }
        after = join(dir, latest.file);
        tier = latest.tier;
        branch = latest.branch;
        timestamp = latest.timestamp;
    }
    const candidates = runs.filter(
        (run) => run.tier === tier && join(dir, run.file) !== after && run.timestamp <= timestamp,
    );
    if (candidates.length === 0) {
        return null;
    }
    const chosen = candidates.find((run) => run.branch === branch) ?? candidates[0]!;
    return {before: join(dir, chosen.file), after};
}

/**
 * 读取评测文件并输出比较结果
 */
function main(): void {
    const dir = evalDir();
    const args = process.argv.slice(2);
    for (const given of args.slice(0, 2)) {
        const path = resolveEvalPath(dir, given);
        if (!existsSync(path)) {
            process.stderr.write(`File not found: ${path}\n`);
            process.exit(1);
        }
    }
    const pair = pickPair(dir, args);
    if (!pair) {
        process.stdout.write("No comparable eval runs found. Run `bun run eval:list` to inspect available records.\n");
        process.exit(0);
    }
    const before = JSON.parse(readFileSync(pair.before, "utf8")) as EvalResult;
    const after = JSON.parse(readFileSync(pair.after, "utf8")) as EvalResult;
    if (before.tier !== after.tier) {
        process.stderr.write(
            `Cannot compare different tiers: ${before.tier} vs ${after.tier}. `
            + `Different tiers run different test sets, so their deltas are not meaningful.\n`,
        );
        process.exit(1);
    }
    process.stdout.write(`${formatComparison(compareRuns(before, after, pair.before, pair.after))}\n`);
}

if (import.meta.main) {
    main();
}
