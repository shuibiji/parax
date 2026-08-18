#!/usr/bin/env bun
/**
 * @fileoverview 全部付费跑的汇总:每条用例的通过率、平均花费、最近一次状态。
 * 免费,只读盘。
 *
 * 移植自参考实现 `scripts/eval-summary.ts`(188 行)。
 *
 *   bun run eval:summary [--tier gate|periodic|codex]
 *
 * 它回答的是 eval:list 回答不了的问题:**哪条用例一直不稳**。
 * list 按"跑"分组,一次跑一行;summary 按"用例"分组,一条用例一行。
 */
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {evalDir, type EvalResult} from "../test/helpers/eval-store.ts";

export interface TestStats {
    name: string;
    runs: number;
    passed: number;
    /** 通过率 0-1。 */
    passRate: number;
    avgCostUsd: number;
    usageSamples: number;
    avgDurationMs: number;
    avgTurns: number;
    turnSamples: number;
    /** 最近一次是否通过。 */
    lastPassed: boolean;
    lastTimestamp: string;
}

/** 按用例名聚合全部记录。坏文件跳过。 */
export function aggregate(dir: string, tier?: string): TestStats[] {
    let files: string[];
    try { files = readdirSync(dir).filter((f) => f.endsWith(".json") && !f.startsWith("_partial")); }
    catch { return []; }

    interface Acc {
        runs: number; passed: number; cost: number; duration: number; turns: number;
        usageSamples: number; turnSamples: number; lastPassed: boolean; lastTs: string;
    }
    const acc = new Map<string, Acc>();
    for (const f of files) {
        let d: EvalResult;
        try { d = JSON.parse(readFileSync(join(dir, f), "utf8")) as EvalResult; } catch { continue; }
        if (tier && d.tier !== tier) { continue; }
        for (const t of d.tests ?? []) {
            const a = acc.get(t.name) ?? {
                runs: 0, passed: 0, cost: 0, duration: 0, turns: 0,
                usageSamples: 0, turnSamples: 0, lastPassed: false, lastTs: "",
            };
            a.runs++;
            if (t.passed) { a.passed++; }
            if (t.usageReported !== false) {
                a.cost += t.costUsd;
                a.usageSamples++;
                if (t.turnsUsed !== undefined) { a.turns += t.turnsUsed; a.turnSamples++; }
            }
            a.duration += t.durationMs;
            // 最近一次:按时间戳取,不靠文件读取顺序
            if ((d.timestamp ?? "") >= a.lastTs) { a.lastTs = d.timestamp ?? ""; a.lastPassed = t.passed; }
            acc.set(t.name, a);
        }
    }

    const out: TestStats[] = [];
    for (const [name, a] of acc) {
        out.push({
            name, runs: a.runs, passed: a.passed,
            passRate: a.runs > 0 ? a.passed / a.runs : 0,
            avgCostUsd: a.usageSamples > 0 ? a.cost / a.usageSamples : 0,
            usageSamples: a.usageSamples,
            avgDurationMs: a.runs > 0 ? a.duration / a.runs : 0,
            avgTurns: a.turnSamples > 0 ? a.turns / a.turnSamples : 0,
            turnSamples: a.turnSamples,
            lastPassed: a.lastPassed, lastTimestamp: a.lastTs,
        });
    }
    // 通过率低的排前面 —— 那才是要看的
    out.sort((x, y) => x.passRate - y.passRate || y.avgCostUsd - x.avgCostUsd);
    return out;
}

export function formatStats(stats: readonly TestStats[]): string {
    if (stats.length === 0) {
        return "还没有付费跑记录。先跑：PARAX_EVALS=1 bun run test:gate";
    }
    const L: string[] = ["", `逐用例汇总（${stats.length} 条用例，通过率低的排前面）`];
    L.push("─".repeat(88));
    L.push("  用例                                  通过率    跑过   平均花费   平均轮次   最近");
    for (const s of stats) {
        const name = (s.name.length > 34 ? `${s.name.slice(0, 31)}...` : s.name).padEnd(34);
        const rate = `${Math.round(s.passRate * 100)}%`;
        const cost = s.usageSamples > 0 ? `$${s.avgCostUsd.toFixed(2)}` : "未知";
        const turns = s.turnSamples > 0 ? s.avgTurns.toFixed(0) : "未知";
        L.push(`  ${name}  ${rate.padStart(6)}  ${String(s.runs).padStart(5)}  ` +
               `${cost.padStart(8)}  ${turns.padStart(8)}   ${s.lastPassed ? "过" : "挂"}`);
    }
    L.push("─".repeat(88));
    const flaky = stats.filter((s) => s.runs >= 2 && s.passRate > 0 && s.passRate < 1);
    if (flaky.length > 0) {
        L.push(`  时好时坏的 ${flaky.length} 条：${flaky.map((s) => s.name).join("、")}`);
        L.push("  （通过率在 0 和 1 之间 = 同一条用例有时过有时挂，先查这些）");
    }
    return L.join("\n");
}

if (import.meta.main) {
    const i = process.argv.indexOf("--tier");
    const tier = i >= 0 ? process.argv[i + 1] : undefined;
    process.stdout.write(`${formatStats(aggregate(evalDir(), tier))}\n`);
}
