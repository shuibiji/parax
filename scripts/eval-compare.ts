#!/usr/bin/env bun
/**
 * @fileoverview 比两次付费跑。免费,只读盘。
 *
 * 移植自参考实现 `scripts/eval-compare.ts`(97 行),三种用法与它同形：
 *
 *   bun run eval:compare              # 同档位最近两次
 *   bun run eval:compare <文件>        # 该文件 vs 它的前一次
 *   bun run eval:compare <甲> <乙>     # 指定两个文件
 *
 * 比较逻辑本身在 test/helpers/eval-store.ts,这里只管挑文件与打印。
 */
import {existsSync, readFileSync} from "node:fs";
import {isAbsolute, join} from "node:path";
import {
    compareRuns, evalDir, findPreviousRun, formatComparison, type EvalResult,
} from "../test/helpers/eval-store.ts";
import {loadRuns} from "./eval-list.ts";

/** 把用户给的路径解析成实际文件:绝对路径直接用,否则当成 eval 目录下的文件名。 */
export function resolveEvalPath(dir: string, given: string): string {
    return isAbsolute(given) ? given : join(dir, given);
}

/**
 * 按参数挑出要比的两个文件。返回 null 表示挑不出来(调用方负责报错)。
 * 导出给测试用 —— 挑错文件比不出东西,而且不会报错,只会给出误导的结论。
 */
export function pickPair(dir: string, argv: readonly string[]): {before: string; after: string} | null {
    if (argv.length >= 2) {
        return {before: resolveEvalPath(dir, argv[0]!), after: resolveEvalPath(dir, argv[1]!)};
    }
    if (argv.length === 1) {
        const after = resolveEvalPath(dir, argv[0]!);
        if (!existsSync(after)) { return null; }
        const d = JSON.parse(readFileSync(after, "utf8")) as EvalResult;
        const before = findPreviousRun(dir, d.tier, d.branch, after);
        return before ? {before, after} : null;
    }
    // 无参数:同档位最近两次。以最新那次的档位为准,免得把 gate 和 periodic 混着比。
    const runs = loadRuns(dir);
    if (runs.length < 2) { return null; }
    const tier = runs[0]!.tier;
    const sameTier = runs.filter((r) => r.tier === tier);
    if (sameTier.length < 2) { return null; }
    return {before: join(dir, sameTier[1]!.file), after: join(dir, sameTier[0]!.file)};
}

if (import.meta.main) {
    const dir = evalDir();
    const pair = pickPair(dir, process.argv.slice(2));
    if (!pair) {
        process.stdout.write("No comparable eval runs found. Run `bun run eval:list` to inspect available records.\n");
        process.exit(0);
    }
    for (const p of [pair.before, pair.after]) {
        if (!existsSync(p)) {
            process.stderr.write(`File not found: ${p}\n`);
            process.exit(1);
        }
    }
    const before = JSON.parse(readFileSync(pair.before, "utf8")) as EvalResult;
    const after = JSON.parse(readFileSync(pair.after, "utf8")) as EvalResult;
    if (before.tier !== after.tier) {
        process.stderr.write(
            `Cannot compare different tiers: ${before.tier} vs ${after.tier}. ` +
            `Different tiers run different test sets, so their deltas are not meaningful.\n`);
        process.exit(1);
    }
    process.stdout.write(`${formatComparison(compareRuns(before, after, pair.before, pair.after))}\n`);
}
