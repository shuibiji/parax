#!/usr/bin/env bun
/**
 * @fileoverview 列出历史付费评测记录
 */

import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {evalDir, type EvalResult} from "../test/helpers/eval-store.ts";

/**
 * 评测记录列表的命令行参数
 */
interface Args {
    branch: string | null;
    tier: string | null;
    limit: number;
}

/**
 * 解析评测记录列表参数
 * @param argv 命令行参数
 * @returns 分支档位和数量限制
 */
export function parseListArgs(argv: readonly string[]): Args {
    const output: Args = {branch: null, tier: null, limit: 20};
    for (let index = 0; index < argv.length; index++) {
        const next = argv[index + 1];
        if (argv[index] === "--branch" && next && !next.startsWith("--")) {
            output.branch = next;
            index++;
        } else if (argv[index] === "--tier" && next && !next.startsWith("--")) {
            output.tier = next;
            index++;
        } else if (argv[index] === "--limit" && next && !next.startsWith("--")) {
            if (/^[1-9]\d*$/.test(next)) {
                output.limit = Number(next);
            }
            index++;
        }
    }
    return output;
}

/**
 * 单次付费评测的列表摘要
 */
interface RunSummary {
    file: string;
    timestamp: string;
    branch: string;
    tier: string;
    passed: number;
    total: number;
    costUsd: number;
    usageComplete: boolean;
    durationMs: number;
}

/**
 * 列出已完成的评测记录文件
 * @param dir 评测记录目录
 */
export function evalFiles(dir: string): string[] {
    try {
        return readdirSync(dir).filter((file) => file.endsWith(".json") && !file.startsWith("_partial"));
    } catch {
        return [];
    }
}

/**
 * 读取并筛选评测记录
 * @param dir 评测记录目录
 * @param filter 分支和档位筛选条件
 * @returns 按时间倒序排列的评测摘要
 */
export function loadRuns(dir: string, filter: Partial<Args> = {}): RunSummary[] {
    const runs: RunSummary[] = [];
    for (const file of evalFiles(dir)) {
        try {
            const result = JSON.parse(readFileSync(join(dir, file), "utf8")) as EvalResult;
            if (filter.branch && result.branch !== filter.branch) {
                continue;
            }
            if (filter.tier && result.tier !== filter.tier) {
                continue;
            }
            runs.push({
                file,
                timestamp: result.timestamp ?? "",
                branch: result.branch ?? "?",
                tier: result.tier ?? "?",
                passed: result.passed ?? 0,
                total: result.totalTests ?? 0,
                costUsd: result.totalCostUsd ?? 0,
                usageComplete: result.usageComplete !== false,
                durationMs: result.totalDurationMs ?? 0,
            });
        } catch {
            // 略过损坏的历史评测记录
        }
    }
    runs.sort((left, right) => right.timestamp.localeCompare(left.timestamp));
    return runs;
}

/**
 * 将评测摘要排版为终端表格
 * @param runs 评测摘要
 * @param limit 最大显示数量
 * @param filtered 是否带有筛选条件
 * @returns 终端表格
 */
export function formatRuns(runs: readonly RunSummary[], limit: number, filtered = false): string {
    if (runs.length === 0) {
        return filtered
            ? "No matching paid eval runs."
            : "No paid eval runs yet. Start with: PARAX_EVALS=1 bun run test:gate";
    }
    const lines: string[] = [
        `\nPaid eval runs (${runs.length} total, showing latest ${Math.min(limit, runs.length)})`,
    ];
    lines.push("─".repeat(88));
    lines.push("  Time              Branch          Tier      Passed    Cost      Duration");
    for (const run of runs.slice(0, limit)) {
        const when = run.timestamp.replace("T", " ").slice(0, 16);
        const branch = (run.branch.length > 14 ? `${run.branch.slice(0, 11)}...` : run.branch).padEnd(14);
        const ratio = `${run.passed}/${run.total}`;
        const flag = run.passed === run.total ? " " : "!";
        const cost = run.usageComplete
            ? `$${run.costUsd.toFixed(2)}`
            : "unknown";
        lines.push(
            `${flag} ${when}  ${branch}  ${run.tier.padEnd(8)}  ${ratio.padStart(6)}  `
            + `${cost.padStart(8)}  ${`${Math.round(run.durationMs / 1000)}s`.padStart(7)}`,
        );
    }
    lines.push("─".repeat(88));
    const total = runs.reduce((sum, run) => sum + run.costUsd, 0);
    const totalCost = runs.every((run) => run.usageComplete)
        ? `$${total.toFixed(2)}`
        : "usage unknown";
    lines.push(`  Total cost: ${totalCost}    (! means that run had failed tests)`);
    return lines.join("\n");
}

/**
 * 读取参数并输出历史付费评测表格
 */
function main(): void {
    const args = parseListArgs(process.argv.slice(2));
    const filtered = Boolean(args.branch || args.tier);
    process.stdout.write(`${formatRuns(loadRuns(evalDir(), args), args.limit, filtered)}\n`);
}

if (import.meta.main) {
    main();
}
