/**
 * @fileoverview 持久化评测结果并与上一次运行对比
 */
import {existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync} from "node:fs";
import {hostname} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {deriveSlug, projectDir} from "../../lib/config/settings.ts";
import {expandTilde} from "../../lib/atomic-file.ts";

/**
 * 评测结果文件格式版本
 */
export const EVAL_SCHEMA_VERSION = 2;

/**
 * ParaX 评测档位
 */
export type EvalTier = "gate" | "periodic" | "codex";

/**
 * 单个评测用例的持久化结果
 */
export interface EvalTestEntry {
    name: string;
    suite: string;
    passed: boolean;
    durationMs: number;
    costUsd: number;
    turnsUsed?: number;
    usageReported?: boolean;
    model?: string;
    exitReason?: string;
    toolCounts?: Record<string, number>;
    transcriptDir?: string;
    error?: string;
}

/**
 * 一次评测运行的持久化结果
 */
export interface EvalResult {
    schemaVersion: number;
    version: string;
    branch: string;
    gitSha: string;
    timestamp: string;
    hostname: string;
    tier: EvalTier;
    totalTests: number;
    passed: number;
    failed: number;
    totalCostUsd: number;
    usageComplete?: boolean;
    totalDurationMs: number;
    wallClockMs?: number;
    tests: EvalTestEntry[];
    partial?: boolean;
}

// 评测目录与仓库元信息

/**
 * 返回当前项目的评测目录
 * @returns 绝对评测目录
 */
export function evalDir(): string {
    return expandTilde(join(projectDir(deriveSlug()), "evals"));
}

/**
 * 读取当前 Git 分支和提交
 * @returns Git 元信息
 */
function gitInfo(): {branch: string; sha: string} {
    /**
     * 执行只读 Git 查询
     * @param args Git 参数
     * @returns 标准输出
     */
    const run = (...args: string[]): string => {
        return (spawnSync("git", args, {encoding: "utf8", timeout: 5000}).stdout ?? "").trim();
    };
    return {
        branch: run("rev-parse", "--abbrev-ref", "HEAD") || "unknown",
        sha: run("rev-parse", "--short", "HEAD") || "unknown",
    };
}

/**
 * 读取仓库版本号
 * @param root 仓库根目录
 * @returns 版本号或 unknown
 */
function repoVersion(root: string): string {
    try {
        const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {version?: string};
        return pkg.version ?? "unknown";
    } catch {
        return "unknown";
    }
}

// 评测结果比较

/**
 * 统计每个工具的调用次数
 * @param calls 工具调用列表
 * @returns 工具计数
 */
export function countTools(calls: readonly {tool: string}[]): Record<string, number> {
    const output: Record<string, number> = {};
    for (const call of calls) {
        output[call.tool] = (output[call.tool] ?? 0) + 1;
    }
    return output;
}

/**
 * 查找上一次可比较的评测结果
 * @param dir 评测目录
 * @param tier 评测档位
 * @param branch 当前分支
 * @param exclude 本次结果路径
 * @returns 上一次结果路径
 */
export function findPreviousRun(
    dir: string, tier: EvalTier, branch: string, exclude: string,
): string | null {
    let files: string[];
    try {
        files = readdirSync(dir)
            .filter((file) => file.endsWith(".json") && !file.startsWith("_partial"));
    } catch {
        return null;
    }

    const entries: {file: string; branch: string; timestamp: string}[] = [];
    for (const file of files) {
        const full = join(dir, file);
        if (full === exclude) {
            continue;
        }
        try {
            const result = JSON.parse(readFileSync(full, "utf8")) as Partial<EvalResult>;
            if (result.tier !== tier) {
                continue;
            }
            entries.push({
                file: full,
                branch: result.branch ?? "",
                timestamp: result.timestamp ?? "",
            });
        } catch {
            continue;
        }
    }
    if (entries.length === 0) {
        return null;
    }
    entries.sort((left, right) => right.timestamp.localeCompare(left.timestamp));
    return (entries.find((entry) => entry.branch === branch) ?? entries[0]!).file;
}

/**
 * 单个用例在两次运行间的变化
 */
export interface TestDelta {
    name: string;
    before: {
        passed: boolean; costUsd: number; turnsUsed?: number; durationMs?: number; tools: number;
        usageReported: boolean;
    };
    after: {
        passed: boolean; costUsd: number; turnsUsed?: number; durationMs?: number; tools: number;
        usageReported: boolean;
    };
    change: "improved" | "regressed" | "unchanged";
}

/**
 * 两次评测运行的完整对比
 */
export interface Comparison {
    beforeFile: string;
    afterFile: string;
    beforeBranch: string;
    afterBranch: string;
    beforeTimestamp: string;
    deltas: TestDelta[];
    costDelta: number | null;
    durationDelta: number;
    improved: number;
    regressed: number;
    unchanged: number;
    toolsBefore: number;
    toolsAfter: number;
    toolBreakdown: Record<string, [number, number]>;
}

/**
 * 汇总工具调用次数
 * @param tools 工具调用计数
 * @returns 总调用次数
 */
const sumTools = (tools?: Record<string, number>): number => {
    return Object.values(tools ?? {}).reduce((total, count) => total + count, 0);
};

/**
 * 判断用例是否报告了用量
 * @param entry 评测用例
 * @returns 是否报告用量
 */
const hasReportedUsage = (entry: EvalTestEntry | undefined): boolean => {
    return entry !== undefined && entry.usageReported !== false;
};

/**
 * 按用例名比较两次评测运行
 * @param before 上一次结果
 * @param after 本次结果
 * @param beforeFile 上一次结果路径
 * @param afterFile 本次结果路径
 * @returns 完整对比结果
 */
export function compareRuns(
    before: EvalResult, after: EvalResult, beforeFile: string, afterFile: string,
): Comparison {
    const deltas: TestDelta[] = [];
    let improved = 0, regressed = 0, unchanged = 0;
    let toolsBefore = 0, toolsAfter = 0;
    const agg: Record<string, [number, number]> = {};

    /**
     * 累加工具调用计数
     * @param tools 工具调用计数
     * @param slot 对比结果中的位置
     */
    const track = (tools: Record<string, number> | undefined, slot: 0 | 1): void => {
        for (const [name, count] of Object.entries(tools ?? {})) {
            const current = agg[name] ?? [0, 0];
            current[slot] += count;
            agg[name] = current;
        }
    };

    const beforeMap = new Map(before.tests.map((t) => [t.name, t]));
    for (const a of after.tests) {
        const b = beforeMap.get(a.name);
        const bt = sumTools(b?.toolCounts), at = sumTools(a.toolCounts);
        toolsBefore += bt; toolsAfter += at;
        track(b?.toolCounts, 0); track(a.toolCounts, 1);

        let change: TestDelta["change"] = "unchanged";
        if (b) {
            if (!b.passed && a.passed) {
                change = "improved";
                improved += 1;
            } else if (b.passed && !a.passed) {
                change = "regressed";
                regressed += 1;
            } else {
                unchanged += 1;
            }
        } else {
            unchanged += 1;
        }

        deltas.push({
            name: a.name,
            before: {
                passed: b?.passed ?? false, costUsd: b?.costUsd ?? 0,
                turnsUsed: hasReportedUsage(b) ? b?.turnsUsed : undefined,
                durationMs: b?.durationMs, tools: bt, usageReported: hasReportedUsage(b),
            },
            after: {
                passed: a.passed, costUsd: a.costUsd,
                turnsUsed: hasReportedUsage(a) ? a.turnsUsed : undefined,
                durationMs: a.durationMs, tools: at, usageReported: hasReportedUsage(a),
            },
            change,
        });
        beforeMap.delete(a.name);
    }
    // 上次有、这次没有的:用例被删或改名了
    for (const [name, b] of beforeMap) {
        const bt = sumTools(b.toolCounts);
        toolsBefore += bt; track(b.toolCounts, 0); unchanged++;
        deltas.push({
            name: `${name} (removed)`,
            before: {
                passed: b.passed, costUsd: b.costUsd,
                turnsUsed: hasReportedUsage(b) ? b.turnsUsed : undefined,
                durationMs: b.durationMs, tools: bt, usageReported: hasReportedUsage(b),
            },
            after: {passed: false, costUsd: 0, tools: 0, usageReported: false},
            change: "unchanged",
        });
    }

    const toolBreakdown: Record<string, [number, number]> = {};
    for (const [name, pair] of Object.entries(agg)) {
        if (pair[0] !== pair[1]) {
            toolBreakdown[name] = pair;
        }
    }

    return {
        beforeFile, afterFile,
        beforeBranch: before.branch, afterBranch: after.branch,
        beforeTimestamp: before.timestamp,
        deltas,
        costDelta: before.usageComplete === false || after.usageComplete === false
            ? null
            : after.totalCostUsd - before.totalCostUsd,
        durationDelta: after.totalDurationMs - before.totalDurationMs,
        improved, regressed, unchanged,
        toolsBefore, toolsAfter, toolBreakdown,
    };
}

/**
 * 把对比结果转换成简短结论
 * @param comparison 评测对比结果
 * @returns 按优先级排列的结论
 */
export function commentary(comparison: Comparison): string[] {
    const notes: string[] = [];
    for (const delta of comparison.deltas.filter((item) => item.change === "regressed")) {
        notes.push(`Regression: "${delta.name}" passed before and fails now. Check it first.`);
    }
    for (const delta of comparison.deltas.filter((item) => item.change === "improved")) {
        notes.push(`Fixed: "${delta.name}" now passes.`);
    }
    for (const delta of comparison.deltas.filter(
        (item) => item.change === "unchanged" && item.after.passed,
    )) {
        const details: string[] = [];
        if (
            delta.before.turnsUsed !== undefined &&
            delta.after.turnsUsed !== undefined &&
            delta.before.turnsUsed > 0
        ) {
            const turnDelta = delta.after.turnsUsed - delta.before.turnsUsed;
            const percentage = Math.round((turnDelta / delta.before.turnsUsed) * 100);
            if (Math.abs(percentage) >= 20 && Math.abs(turnDelta) >= 2) {
                details.push(turnDelta < 0
                    ? `${-turnDelta} fewer turns (${ -percentage}% less)`
                    : `${turnDelta} more turns (${percentage}% more)`);
            }
        }
        if (
            delta.before.durationMs !== undefined &&
            delta.after.durationMs !== undefined &&
            delta.before.durationMs > 0
        ) {
            const durationDelta = delta.after.durationMs - delta.before.durationMs;
            const percentage = Math.round((durationDelta / delta.before.durationMs) * 100);
            if (Math.abs(percentage) >= 20 && Math.abs(durationDelta) >= 5000) {
                details.push(durationDelta < 0
                    ? `${Math.round(-durationDelta / 1000)}s faster`
                    : `${Math.round(durationDelta / 1000)}s slower`);
            }
        }
        if (
            delta.before.usageReported &&
            delta.after.usageReported &&
            delta.before.costUsd > 0
        ) {
            const costDelta = delta.after.costUsd - delta.before.costUsd;
            const percentage = Math.round((costDelta / delta.before.costUsd) * 100);
            if (Math.abs(percentage) >= 30 && Math.abs(costDelta) >= 0.05) {
                details.push(costDelta < 0
                    ? `${-percentage}% cheaper`
                    : `${percentage}% more expensive`);
            }
        }
        if (details.length > 0) {
            notes.push(`"${delta.name}": ${details.join(", ")}.`);
        }
    }
    const stillFailing = comparison.deltas
        .filter((item) => item.change === "unchanged" && !item.after.passed)
        .length;
    if (stillFailing > 0) {
        notes.push(`${stillFailing} tests still fail or disappeared; the run is not stable.`);
    }
    if (comparison.deltas.length >= 3 && comparison.regressed === 0 && notes.length === 0) {
        notes.push("Stable run: no regressions or material efficiency changes.");
    }
    return notes;
}

/**
 * 格式化两次评测运行的详细对比
 * @param comparison 评测对比结果
 * @returns 可读对比正文
 */
export function formatComparison(comparison: Comparison): string {
    const lines: string[] = [];
    const timestamp = comparison.beforeTimestamp
        ? comparison.beforeTimestamp.replace("T", " ").slice(0, 16)
        : "unknown";
    lines.push(`\nCompared with previous run: ${comparison.beforeBranch} @ ${timestamp}`);
    lines.push("─".repeat(72));
    for (const delta of comparison.deltas) {
        const arrow = delta.change === "improved" ? "↑" : delta.change === "regressed" ? "↓" : "=";
        const name = delta.name.length > 32
            ? `${delta.name.slice(0, 29)}...`
            : delta.name.padEnd(32);
        const turns = delta.before.turnsUsed !== undefined && delta.after.turnsUsed !== undefined
            ? ` ${delta.before.turnsUsed}→${delta.after.turnsUsed} turns`
            : "";
        const duration = delta.before.durationMs !== undefined && delta.after.durationMs !== undefined
            ? ` ${Math.round(delta.before.durationMs / 1000)}→${Math.round(delta.after.durationMs / 1000)}s`
            : "";
        const usage = delta.before.usageReported && delta.after.usageReported
            ? ` $${delta.before.costUsd.toFixed(2)}→$${delta.after.costUsd.toFixed(2)}${turns}`
            : " Usage unknown";
        lines.push(
            `  ${name}  ${delta.before.passed ? "pass" : "fail"} → ` +
            `${delta.after.passed ? "pass" : "fail"}  ${arrow}${usage}${duration}`,
        );
    }
    lines.push("─".repeat(72));
    const parts: string[] = [];
    if (comparison.improved > 0) {
        parts.push(`${comparison.improved} fixed`);
    }
    if (comparison.regressed > 0) {
        parts.push(`${comparison.regressed} regressed`);
    }
    if (comparison.unchanged > 0) {
        parts.push(`${comparison.unchanged} unchanged`);
    }
    lines.push(`  Status: ${parts.join(", ")}`);
    lines.push(comparison.costDelta === null
        ? "  Cost: Usage unknown"
        : `  Cost: ${comparison.costDelta >= 0 ? "+" : ""}$${comparison.costDelta.toFixed(2)}`);
    lines.push(
        `  Duration: ${comparison.durationDelta >= 0 ? "+" : ""}` +
        `${Math.round(comparison.durationDelta / 1000)}s`,
    );
    lines.push(
        `  Tool calls: ${comparison.toolsBefore} → ${comparison.toolsAfter} ` +
        `(${comparison.toolsAfter - comparison.toolsBefore >= 0 ? "+" : ""}` +
        `${comparison.toolsAfter - comparison.toolsBefore})`,
    );
    for (const [tool, [before, after]] of Object.entries(comparison.toolBreakdown).sort()) {
        lines.push(`    ${tool}: ${before} → ${after} (${after - before >= 0 ? "+" : ""}${after - before})`);
    }
    const notes = commentary(comparison);
    if (notes.length > 0) {
        lines.push("");
        lines.push("  Conclusion:");
        for (const note of notes) {
            lines.push(`    ${note}`);
        }
    }
    return lines.join("\n");
}

// 工具和轮次预算回归

/**
 * 单个用例的预算回归
 */
export interface BudgetRegression {
    testName: string;
    metric: "tools" | "turns";
    before: number;
    after: number;
    ratio: number;
}

/**
 * 查找超过阈值的工具和轮次增长
 * @param c 评测对比结果
 * @param opts 阈值覆盖值
 * @returns 预算回归列表
 */
export function findBudgetRegressions(
    c: Comparison,
    opts?: {ratioCap?: number; minPriorTools?: number; minPriorTurns?: number},
): BudgetRegression[] {
    const env = Number(process.env["PARAX_BUDGET_RATIO"]);
    const cap = opts?.ratioCap ?? (Number.isFinite(env) && env > 0 ? env : 2.0);
    const minTools = opts?.minPriorTools ?? 5;
    const minTurns = opts?.minPriorTurns ?? 3;
    const out: BudgetRegression[] = [];
    for (const d of c.deltas) {
        if (d.before.tools >= minTools && d.after.tools / d.before.tools > cap) {
            out.push({testName: d.name, metric: "tools",
                      before: d.before.tools, after: d.after.tools,
                      ratio: d.after.tools / d.before.tools});
        }
        const bt = d.before.turnsUsed ?? 0, at = d.after.turnsUsed ?? 0;
        if (bt >= minTurns && at / bt > cap) {
            out.push({testName: d.name, metric: "turns", before: bt, after: at, ratio: at / bt});
        }
    }
    return out;
}

// 评测结果收集器

/**
 * 增量持久化并汇总一次评测运行
 */
export class EvalCollector {
    private readonly tests: EvalTestEntry[] = [];
    private finalized = false;
    private readonly createdAt = Date.now();

    /**
     * 创建指定档位的评测收集器
     * @param tier 评测档位
     * @param dir 评测结果目录
     * @param repoRoot 仓库根目录
     */
    constructor(
        private readonly tier: EvalTier,
        private readonly dir: string = evalDir(),
        private readonly repoRoot: string = join(import.meta.dir, "..", ".."),
    ) {}

    /**
     * 添加并立即持久化一条用例结果
     * @param entry 用例结果
     */
    add(entry: EvalTestEntry): void {
        this.tests.push(entry);
        this.savePartial();
    }

    /**
     * 原子写入增量结果
     */
    private savePartial(): void {
        try {
            mkdirSync(this.dir, {recursive: true});
            const path = join(this.dir, `_partial-${this.tier}.json`);
            const tmp = `${path}.tmp`;
            writeFileSync(tmp, `${JSON.stringify(this.snapshot(true), null, 2)}\n`);
            renameSync(tmp, path);
        } catch {
            // 评测留痕失败不能拖垮被测流程
        }
    }

    /**
     * 构建当前收集状态的快照
     * @param partial 是否为增量结果
     * @returns 评测结果快照
     */
    private snapshot(partial: boolean): EvalResult {
        const git = gitInfo();
        const passed = this.tests.filter((t) => t.passed).length;
        const base: EvalResult = {
            schemaVersion: EVAL_SCHEMA_VERSION,
            version: repoVersion(this.repoRoot),
            branch: git.branch,
            gitSha: git.sha,
            timestamp: new Date().toISOString(),
            hostname: hostname(),
            tier: this.tier,
            totalTests: this.tests.length,
            passed,
            failed: this.tests.length - passed,
            totalCostUsd: Math.round(this.tests.reduce((s, t) => s + t.costUsd, 0) * 100) / 100,
            usageComplete: this.tests.every((test) => test.usageReported !== false),
            totalDurationMs: this.tests.reduce((s, t) => s + t.durationMs, 0),
            tests: this.tests,
        };
        if (partial) {
            return {...base, partial: true};
        }
        return {...base, wallClockMs: Date.now() - this.createdAt};
    }

    /**
     * 写入正式结果并输出与上一次的对比
     * @returns 正式结果路径，未收集用例时返回 null
     */
    finalize(): string | null {
        if (this.finalized || this.tests.length === 0) {
            return null;
        }
        this.finalized = true;

        const result = this.snapshot(false);
        mkdirSync(this.dir, {recursive: true});
        // 秒级时间戳避免同一分钟内的结果互相覆盖
        const stamp = result.timestamp.replace(/[:.]/g, "").replace("T", "-").slice(0, 17);
        const safeBranch = result.branch.replace(/[^a-zA-Z0-9._-]/g, "-");
        const base = `${result.version}-${safeBranch}-${this.tier}-${stamp}`;
        let file = join(this.dir, `${base}.json`);
        for (let index = 2; existsSync(file); index += 1) {
            file = join(this.dir, `${base}-${index}.json`);
        }
        writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);

        process.stderr.write(`${formatSummary(result, file)}\n`);

        try {
            const prev = findPreviousRun(this.dir, this.tier, result.branch, file);
            if (prev && existsSync(prev)) {
                const before = JSON.parse(readFileSync(prev, "utf8")) as EvalResult;
                process.stderr.write(`${formatComparison(compareRuns(before, result, prev, file))}\n`);
            } else {
                process.stderr.write("\nNo previous run is available for comparison.\n");
            }
        } catch (error) {
            process.stderr.write(`\nComparison failed: ${(error as Error).message}\n`);
        }
        return file;
    }
}

/**
 * 格式化一次评测运行的结果表
 * @param result 评测结果
 * @param file 结果文件路径
 * @returns 可读结果表
 */
export function formatSummary(result: EvalResult, file: string): string {
    const lines: string[] = [
        "",
        `Evaluation results — v${result.version} @ ${result.branch} (${result.gitSha}) — ${result.tier}`,
    ];
    lines.push("═".repeat(72));
    for (const testEntry of result.tests) {
        const name = testEntry.name.length > 36
            ? `${testEntry.name.slice(0, 33)}...`
            : testEntry.name.padEnd(36);
        const turns = testEntry.usageReported === false
            ? "unknown"
            : testEntry.turnsUsed !== undefined ? `${testEntry.turnsUsed} turns` : "";
        const cost = testEntry.usageReported === false
            ? "Usage unknown"
            : `$${testEntry.costUsd.toFixed(2)}`;
        const duration = testEntry.durationMs
            ? `${Math.round(testEntry.durationMs / 1000)}s`
            : "";
        lines.push(
            `  ${name} ${testEntry.passed ? "pass" : "fail"} ` +
            `${cost.padStart(13)} ${turns.padStart(9)} ${duration.padStart(6)}`,
        );
    }
    lines.push("─".repeat(72));
    const totalCost = result.usageComplete === false
        ? "Usage unknown"
        : `$${result.totalCostUsd.toFixed(2)}`;
    lines.push(
        `  Total: ${result.passed}/${result.totalTests} passed    ` +
        `${totalCost}    ${Math.round(result.totalDurationMs / 1000)}s`,
    );
    lines.push(`  Saved: ${file}`);
    return lines.join("\n");
}
