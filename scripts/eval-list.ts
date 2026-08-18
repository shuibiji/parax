#!/usr/bin/env bun
/**
 * @fileoverview 列出历史付费跑。免费,只读盘。
 *
 * 移植自参考实现 `scripts/eval-list.ts`(117 行)。用法与它同形。
 *
 *   bun run eval:list [--branch <名>] [--tier gate|periodic|codex] [--limit N]
 *
 * 结果存在 `~/.parax/projects/<slug>/evals/`,由 test/helpers/eval-store.ts 写入。
 */
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {evalDir, type EvalResult} from "../test/helpers/eval-store.ts";

interface Args {
    branch: string | null;
    tier: string | null;
    limit: number;
}

/** 解析命令行。导出给测试用 —— 参数解析错了会静默筛掉全部记录。 */
export function parseListArgs(argv: readonly string[]): Args {
    const out: Args = {branch: null, tier: null, limit: 20};
    for (let i = 0; i < argv.length; i++) {
        const next = argv[i + 1];
        if (argv[i] === "--branch" && next) { out.branch = next; i++; }
        else if (argv[i] === "--tier" && next) { out.tier = next; i++; }
        else if (argv[i] === "--limit" && next) {
            const n = Number.parseInt(next, 10);
            if (Number.isFinite(n) && n > 0) { out.limit = n; }
            i++;
        }
    }
    return out;
}

export interface RunSummary {
    file: string;
    timestamp: string;
    branch: string;
    tier: string;
    version: string;
    passed: number;
    total: number;
    costUsd: number;
    usageComplete: boolean;
    durationMs: number;
}

/** 读一个目录里的全部记录,按时间倒序。坏文件跳过,不让一个坏文件毁掉整张表。 */
export function loadRuns(dir: string, filter: Partial<Args> = {}): RunSummary[] {
    let files: string[];
    try { files = readdirSync(dir).filter((f) => f.endsWith(".json") && !f.startsWith("_partial")); }
    catch { return []; }

    const runs: RunSummary[] = [];
    for (const f of files) {
        try {
            const d = JSON.parse(readFileSync(join(dir, f), "utf8")) as EvalResult;
            if (filter.branch && d.branch !== filter.branch) { continue; }
            if (filter.tier && d.tier !== filter.tier) { continue; }
            runs.push({
                file: f, timestamp: d.timestamp ?? "", branch: d.branch ?? "?",
                tier: d.tier ?? "?", version: d.version ?? "?",
                passed: d.passed ?? 0, total: d.totalTests ?? 0,
                costUsd: d.totalCostUsd ?? 0,
                usageComplete: d.usageComplete !== false,
                durationMs: d.totalDurationMs ?? 0,
            });
        } catch { continue; }
    }
    runs.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return runs;
}

/** 排成表格。 */
export function formatRuns(runs: readonly RunSummary[], limit: number): string {
    if (runs.length === 0) {
        return "还没有付费跑记录。先跑：PARAX_EVALS=1 bun run test:gate";
    }
    const L: string[] = [`\n历史付费跑（共 ${runs.length} 次，显示最近 ${Math.min(limit, runs.length)} 次）`];
    L.push("─".repeat(88));
    L.push("  时间              分支            档位      通过     花费      耗时");
    for (const r of runs.slice(0, limit)) {
        const when = r.timestamp.replace("T", " ").slice(0, 16);
        const branch = (r.branch.length > 14 ? `${r.branch.slice(0, 11)}...` : r.branch).padEnd(14);
        const ratio = `${r.passed}/${r.total}`;
        const flag = r.passed === r.total ? " " : "!";
        const cost = r.usageComplete
            ? `$${r.costUsd.toFixed(2)}`
            : "未知";
        L.push(`${flag} ${when}  ${branch}  ${r.tier.padEnd(8)}  ${ratio.padStart(6)}  ` +
               `${cost.padStart(8)}  ${`${Math.round(r.durationMs / 1000)}秒`.padStart(7)}`);
    }
    L.push("─".repeat(88));
    const total = runs.reduce((s, r) => s + r.costUsd, 0);
    const totalCost = runs.every((r) => r.usageComplete)
        ? `$${total.toFixed(2)}`
        : "用量未知";
    L.push(`  累计花费：${totalCost}    （行首 ! = 那次有用例挂了）`);
    return L.join("\n");
}

if (import.meta.main) {
    const args = parseListArgs(process.argv.slice(2));
    process.stdout.write(`${formatRuns(loadRuns(evalDir(), args), args.limit)}\n`);
}
