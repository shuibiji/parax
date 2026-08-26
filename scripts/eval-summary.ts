#!/usr/bin/env bun
/**
 * @fileoverview 汇总每条付费评测用例的历史表现
 */

import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {evalDir, type EvalResult} from "../test/helpers/eval-store.ts";

/**
 * 单条评测用例的累计统计
 */
export interface TestStats {
    name: string;
    runs: number;
    passed: number;
    // 范围为零到一的通过率
    passRate: number;
    avgCostUsd: number;
    usageSamples: number;
    avgDurationMs: number;
    avgTurns: number;
    turnSamples: number;
    // 最近一次评测是否通过
    lastPassed: boolean;
    lastTimestamp: string;
}

/**
 * 聚合单条评测用例的内部累计值
 */
interface Accumulator {
    runs: number;
    passed: number;
    cost: number;
    duration: number;
    turns: number;
    usageSamples: number;
    turnSamples: number;
    lastPassed: boolean;
    lastTimestamp: string;
}

/**
 * 按用例名聚合全部评测记录
 * @param dir 评测记录目录
 * @param tier 可选评测档位
 * @returns 按通过率升序排列的用例统计
 */
export function aggregate(dir: string, tier?: string): TestStats[] {
    let files: string[];
    try {
        files = readdirSync(dir).filter((file) => file.endsWith(".json") && !file.startsWith("_partial"));
    } catch {
        return [];
    }

    const accumulators = new Map<string, Accumulator>();
    for (const file of files) {
        let result: EvalResult;
        try {
            result = JSON.parse(readFileSync(join(dir, file), "utf8")) as EvalResult;
        } catch {
            continue;
        }
        if (tier && result.tier !== tier) {
            continue;
        }
        for (const test of result.tests ?? []) {
            const accumulator = accumulators.get(test.name) ?? {
                runs: 0,
                passed: 0,
                cost: 0,
                duration: 0,
                turns: 0,
                usageSamples: 0,
                turnSamples: 0,
                lastPassed: false,
                lastTimestamp: "",
            };
            accumulator.runs++;
            if (test.passed) {
                accumulator.passed++;
            }
            if (test.usageReported !== false) {
                accumulator.cost += test.costUsd;
                accumulator.usageSamples++;
                if (test.turnsUsed !== undefined) {
                    accumulator.turns += test.turnsUsed;
                    accumulator.turnSamples++;
                }
            }
            accumulator.duration += test.durationMs;
            // 最近状态严格按记录时间戳选择
            if ((result.timestamp ?? "") >= accumulator.lastTimestamp) {
                accumulator.lastTimestamp = result.timestamp ?? "";
                accumulator.lastPassed = test.passed;
            }
            accumulators.set(test.name, accumulator);
        }
    }

    const output: TestStats[] = [];
    for (const [name, accumulator] of accumulators) {
        output.push({
            name,
            runs: accumulator.runs,
            passed: accumulator.passed,
            passRate: accumulator.runs > 0 ? accumulator.passed / accumulator.runs : 0,
            avgCostUsd: accumulator.usageSamples > 0 ? accumulator.cost / accumulator.usageSamples : 0,
            usageSamples: accumulator.usageSamples,
            avgDurationMs: accumulator.runs > 0 ? accumulator.duration / accumulator.runs : 0,
            avgTurns: accumulator.turnSamples > 0 ? accumulator.turns / accumulator.turnSamples : 0,
            turnSamples: accumulator.turnSamples,
            lastPassed: accumulator.lastPassed,
            lastTimestamp: accumulator.lastTimestamp,
        });
    }
    // 优先展示通过率最低且平均花费最高的用例
    output.sort((left, right) => left.passRate - right.passRate || right.avgCostUsd - left.avgCostUsd);
    return output;
}

/**
 * 将逐用例统计排版为终端表格
 * @param stats 逐用例统计
 * @returns 终端表格
 */
export function formatStats(stats: readonly TestStats[]): string {
    if (stats.length === 0) {
        return "No paid eval runs yet. Start with: PARAX_EVALS=1 bun run test:gate";
    }
    const lines: string[] = [
        "",
        `Per-test summary (${stats.length} tests, lowest pass rate first)`,
    ];
    lines.push("─".repeat(88));
    lines.push("  Test                                  Pass rate  Runs   Avg cost  Avg turns  Latest");
    for (const stat of stats) {
        const name = (stat.name.length > 34 ? `${stat.name.slice(0, 31)}...` : stat.name).padEnd(34);
        const rate = `${Math.round(stat.passRate * 100)}%`;
        const cost = stat.usageSamples > 0 ? `$${stat.avgCostUsd.toFixed(2)}` : "unknown";
        const turns = stat.turnSamples > 0 ? stat.avgTurns.toFixed(0) : "unknown";
        lines.push(
            `  ${name}  ${rate.padStart(6)}  ${String(stat.runs).padStart(5)}  `
            + `${cost.padStart(8)}  ${turns.padStart(8)}   ${stat.lastPassed ? "PASS" : "FAIL"}`,
        );
    }
    lines.push("─".repeat(88));
    const flaky = stats.filter((stat) => stat.runs >= 2 && stat.passRate > 0 && stat.passRate < 1);
    if (flaky.length > 0) {
        lines.push(`  Flaky tests: ${flaky.length}: ${flaky.map((stat) => stat.name).join(", ")}`);
        lines.push("  (A pass rate between 0 and 1 means the same test both passed and failed.)");
    }
    return lines.join("\n");
}

/**
 * 读取档位参数并输出逐用例汇总
 */
function main(): void {
    const index = process.argv.indexOf("--tier");
    const tier = index >= 0 ? process.argv[index + 1] : undefined;
    process.stdout.write(`${formatStats(aggregate(evalDir(), tier))}\n`);
}

if (import.meta.main) {
    main();
}
