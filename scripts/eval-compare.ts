#!/usr/bin/env bun
/**
 * @fileoverview 选择并比较两次付费评测记录
 */

import {existsSync, readFileSync} from "node:fs";
import {isAbsolute, join} from "node:path";
import {
    compareRuns,
    evalDir,
    findPreviousRun,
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
 * 无参数时只在最新评测的同一档位内选择最近两次记录
 * @param dir 评测记录目录
 * @param argv 命令行参数
 * @returns 前后评测文件或空值
 */
export function pickPair(dir: string, argv: readonly string[]): {before: string; after: string} | null {
    if (argv.length >= 2) {
        return {before: resolveEvalPath(dir, argv[0]!), after: resolveEvalPath(dir, argv[1]!)};
    }
    if (argv.length === 1) {
        const after = resolveEvalPath(dir, argv[0]!);
        if (!existsSync(after)) {
            return null;
        }
        const result = JSON.parse(readFileSync(after, "utf8")) as EvalResult;
        const before = findPreviousRun(dir, result.tier, result.branch, after);
        return before ? {before, after} : null;
    }
    // 无参数时按最新记录的档位选择最近两次
    const runs = loadRuns(dir);
    if (runs.length < 2) {
        return null;
    }
    const tier = runs[0]!.tier;
    const sameTier = runs.filter((run) => run.tier === tier);
    if (sameTier.length < 2) {
        return null;
    }
    return {before: join(dir, sameTier[1]!.file), after: join(dir, sameTier[0]!.file)};
}

/**
 * 读取评测文件并输出比较结果
 */
function main(): void {
    const dir = evalDir();
    const pair = pickPair(dir, process.argv.slice(2));
    if (!pair) {
        process.stdout.write("No comparable eval runs found. Run `bun run eval:list` to inspect available records.\n");
        process.exit(0);
    }
    for (const path of [pair.before, pair.after]) {
        if (!existsSync(path)) {
            process.stderr.write(`File not found: ${path}\n`);
            process.exit(1);
        }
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
