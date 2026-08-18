/**
 * @fileoverview 付费跑的结果存下来、跟上次比。
 *
 * 移植自参考实现 `test/helpers/eval-store.ts`(786 行)。机制照抄:
 * 收集器边跑边原子落盘 → 收尾写正式文件 → 自动与上一次比 → 把数字翻成人话。
 *
 * ## 它补的洞
 *
 * 此前 parax 跑完一次付费用例,结果只在 stderr 打一行就没了。
 * 2026-07-28 那次 autoplan 串跑花了 $4.107、59 轮、767 秒,数据除了贴进对话里
 * **哪儿都没存** —— 下次再跑不知道是快了还是慢了、贵了还是便宜了、
 * 工具调用是不是悄悄翻倍。钱花了,证据没留下。
 *
 * ## 与参考实现的差异(都是 parax 侧的事实,不是随手改)
 *
 * 1. **项目目录直接用 `projectDir()`**。参考实现要起子进程跑 `gstack-slug`
 *    再正则抠 `SLUG=`(它那边 slug 是 bash 脚本);parax 的 `bin/parax-slug.ts`
 *    导出了纯函数,直接 import 即可,少一次进程、少一处解析失败点。
 * 2. **没有 llm-judge 档**。参考实现的 tier 是 `'e2e' | 'llm-judge'`,
 *    parax 还没有 LLM 评委(见 .notes/remaining-plan.md P1.2),所以 tier 取
 *    parax 自己的档位名 `gate | periodic | codex`,与 `PARAX_EVALS_TIER` 同源。
 * 3. **不存完整转录**。参考实现把 `transcript` 整个塞进结果文件,一次跑几 MB。
 *    parax 只存**工具调用计数**(比较需要的就是这个)+ 转录落点路径。
 *    完整转录已由 e2e-fixture 的 logDir 留在样例外(2026-07-28 加的),
 *    存两份是浪费,而且大文件会让 `eval:list` 之类的命令变慢。
 *
 * ## 落点
 *
 * `~/.parax/projects/<slug>/evals/{版本}-{分支}-{档位}-{时间戳}.json`
 * 跑到一半的增量写在同目录的 `_partial-<档位>.json`(原子写,崩了也留得住)。
 */
import {existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync} from "node:fs";
import {hostname} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {deriveSlug, projectDir} from "../../bin/parax-slug.ts";
import {expandTilde} from "../../lib/jsonl-store.ts";

/** 结果文件的格式版本。字段有增删时 +1,读取方按它判断能不能比。 */
export const EVAL_SCHEMA_VERSION = 2;

/** parax 的档位。与 PARAX_EVALS_TIER 同源,不另造一套名字。 */
export type EvalTier = "gate" | "periodic" | "codex";

/** 一条付费用例的结果。 */
export interface EvalTestEntry {
    /** 用例名。**比较靠它配对**,所以改名等于换了一条用例(会显示为 removed + 新增)。 */
    name: string;
    /** 来自哪个测试文件,便于回溯。 */
    suite: string;
    passed: boolean;
    durationMs: number;
    costUsd: number;
    turnsUsed?: number;
    /** false means the CLI result event was unavailable, so costUsd/turnsUsed are not measurements. */
    usageReported?: boolean;
    model?: string;
    /** success | timeout | error_max_turns | exit_code_N */
    exitReason?: string;
    /** 工具名 → 调用次数。预算回归就看它。 */
    toolCounts?: Record<string, number>;
    /** 转录落点(样例外的目录),挂了之后照着去查。 */
    transcriptDir?: string;
    /** 失败时的错误摘要。 */
    error?: string;
}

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
    /** false means totalCostUsd contains only reported entries and is not a complete total. */
    usageComplete?: boolean;
    totalDurationMs: number;
    /** 从收集器建起到收尾的墙钟时间。与 totalDurationMs 的差反映并行度。 */
    wallClockMs?: number;
    tests: EvalTestEntry[];
    /** 增量文件才有;正式文件没有这个字段。 */
    partial?: boolean;
}

// ─── 目录与元信息 ────────────────────────────────────────────────────────────

/** 本项目的 eval 目录。`~/.parax/projects/<slug>/evals/` */
export function evalDir(): string {
    return expandTilde(join(projectDir(deriveSlug()), "evals"));
}

function gitInfo(): {branch: string; sha: string} {
    const run = (...args: string[]): string =>
        (spawnSync("git", args, {encoding: "utf8", timeout: 5000}).stdout ?? "").trim();
    return {
        branch: run("rev-parse", "--abbrev-ref", "HEAD") || "unknown",
        sha: run("rev-parse", "--short", "HEAD") || "unknown",
    };
}

function repoVersion(root: string): string {
    try {
        const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {version?: string};
        return pkg.version ?? "unknown";
    } catch {
        return "unknown";
    }
}

// ─── 纯函数:比较 ────────────────────────────────────────────────────────────

/** 从工具调用列表数出每个工具用了几次。 */
export function countTools(calls: readonly {tool: string}[]): Record<string, number> {
    const out: Record<string, number> = {};
    for (const c of calls) { out[c.tool] = (out[c.tool] ?? 0) + 1; }
    return out;
}

/**
 * 找上一次的结果文件。优先同分支,没有就取最近的任意分支。
 * `exclude` 传本次刚写的那个文件名,免得自己跟自己比。
 */
export function findPreviousRun(
    dir: string, tier: EvalTier, branch: string, exclude: string,
): string | null {
    let files: string[];
    try { files = readdirSync(dir).filter((f) => f.endsWith(".json") && !f.startsWith("_partial")); }
    catch { return null; }

    const entries: {file: string; branch: string; timestamp: string}[] = [];
    for (const f of files) {
        const full = join(dir, f);
        if (full === exclude) { continue; }
        try {
            const d = JSON.parse(readFileSync(full, "utf8")) as Partial<EvalResult>;
            if (d.tier !== tier) { continue; }
            entries.push({file: full, branch: d.branch ?? "", timestamp: d.timestamp ?? ""});
        } catch { continue; }
    }
    if (entries.length === 0) { return null; }
    entries.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return (entries.find((e) => e.branch === branch) ?? entries[0]!).file;
}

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
    /** 工具名 → [上次, 这次],只列变了的。 */
    toolBreakdown: Record<string, [number, number]>;
}

const sumTools = (t?: Record<string, number>): number =>
    Object.values(t ?? {}).reduce((a, b) => a + b, 0);

const hasReportedUsage = (entry: EvalTestEntry | undefined): boolean =>
    entry !== undefined && entry.usageReported !== false;

/** 比较两次跑。**按用例名配对** —— 改了名字就成了"删一条 + 加一条"。 */
export function compareRuns(
    before: EvalResult, after: EvalResult, beforeFile: string, afterFile: string,
): Comparison {
    const deltas: TestDelta[] = [];
    let improved = 0, regressed = 0, unchanged = 0;
    let toolsBefore = 0, toolsAfter = 0;
    const agg: Record<string, [number, number]> = {};

    const track = (t: Record<string, number> | undefined, slot: 0 | 1): void => {
        for (const [name, n] of Object.entries(t ?? {})) {
            const cur = agg[name] ?? [0, 0];
            cur[slot] += n;
            agg[name] = cur;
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
            if (!b.passed && a.passed) { change = "improved"; improved++; }
            else if (b.passed && !a.passed) { change = "regressed"; regressed++; }
            else { unchanged++; }
        } else { unchanged++; }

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
            name: `${name}（已消失）`,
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
        if (pair[0] !== pair[1]) { toolBreakdown[name] = pair; }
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
 * 把数字翻成人话。**回归排最前** —— 那是唯一需要立刻动手的信号。
 * 阈值都带下限,免得在小数字上刷噪音(1→3 是三倍但没意义)。
 */
export function commentary(c: Comparison): string[] {
    const notes: string[] = [];
    for (const d of c.deltas.filter((x) => x.change === "regressed")) {
        notes.push(`回归：「${d.name}」上次过、这次挂了。先查这个。`);
    }
    for (const d of c.deltas.filter((x) => x.change === "improved")) {
        notes.push(`修好了：「${d.name}」现在过了。`);
    }
    for (const d of c.deltas.filter((x) => x.change === "unchanged" && x.after.passed)) {
        const bits: string[] = [];
        if (d.before.turnsUsed !== undefined && d.after.turnsUsed !== undefined && d.before.turnsUsed > 0) {
            const delta = d.after.turnsUsed - d.before.turnsUsed;
            const pct = Math.round((delta / d.before.turnsUsed) * 100);
            if (Math.abs(pct) >= 20 && Math.abs(delta) >= 2) {
                bits.push(delta < 0 ? `少跑 ${-delta} 轮（省 ${-pct}%）` : `多跑 ${delta} 轮（多 ${pct}%）`);
            }
        }
        if (d.before.durationMs !== undefined && d.after.durationMs !== undefined && d.before.durationMs > 0) {
            const delta = d.after.durationMs - d.before.durationMs;
            const pct = Math.round((delta / d.before.durationMs) * 100);
            if (Math.abs(pct) >= 20 && Math.abs(delta) >= 5000) {
                bits.push(delta < 0 ? `快了 ${Math.round(-delta / 1000)} 秒` : `慢了 ${Math.round(delta / 1000)} 秒`);
            }
        }
        if (d.before.usageReported && d.after.usageReported && d.before.costUsd > 0) {
            const delta = d.after.costUsd - d.before.costUsd;
            const pct = Math.round((delta / d.before.costUsd) * 100);
            if (Math.abs(pct) >= 30 && Math.abs(delta) >= 0.05) {
                bits.push(delta < 0 ? `便宜 ${-pct}%` : `贵了 ${pct}%`);
            }
        }
        if (bits.length > 0) { notes.push(`「${d.name}」：${bits.join("、")}。`); }
    }
    const stillFailing = c.deltas.filter((x) => x.change === "unchanged" && !x.after.passed).length;
    if (stillFailing > 0) {
        notes.push(`这次仍有 ${stillFailing} 条未通过或已消失，不能算稳定。`);
    }
    if (c.deltas.length >= 3 && c.regressed === 0 && notes.length === 0) {
        notes.push("这轮很稳 —— 没有回归，效率也没明显变化。");
    }
    return notes;
}

/** 比较结果排成一段人能读的文字。 */
export function formatComparison(c: Comparison): string {
    const L: string[] = [];
    const ts = c.beforeTimestamp ? c.beforeTimestamp.replace("T", " ").slice(0, 16) : "未知";
    L.push(`\n对比上一次：${c.beforeBranch} @ ${ts}`);
    L.push("─".repeat(72));
    for (const d of c.deltas) {
        const arrow = d.change === "improved" ? "↑" : d.change === "regressed" ? "↓" : "=";
        const name = d.name.length > 32 ? `${d.name.slice(0, 29)}...` : d.name.padEnd(32);
        const turns = d.before.turnsUsed !== undefined && d.after.turnsUsed !== undefined
            ? ` ${d.before.turnsUsed}→${d.after.turnsUsed}轮` : "";
        const dur = d.before.durationMs !== undefined && d.after.durationMs !== undefined
            ? ` ${Math.round(d.before.durationMs / 1000)}→${Math.round(d.after.durationMs / 1000)}秒` : "";
        const usage = d.before.usageReported && d.after.usageReported
            ? ` $${d.before.costUsd.toFixed(2)}→$${d.after.costUsd.toFixed(2)}${turns}`
            : " 用量未知";
        L.push(`  ${name}  ${d.before.passed ? "过" : "挂"} → ${d.after.passed ? "过" : "挂"}  ${arrow}` +
               `${usage}${dur}`);
    }
    L.push("─".repeat(72));
    const parts: string[] = [];
    if (c.improved > 0) { parts.push(`${c.improved} 条修好`); }
    if (c.regressed > 0) { parts.push(`${c.regressed} 条回归`); }
    if (c.unchanged > 0) { parts.push(`${c.unchanged} 条不变`); }
    L.push(`  状态：${parts.join("，")}`);
    L.push(c.costDelta === null
        ? "  花费：用量未知"
        : `  花费：${c.costDelta >= 0 ? "+" : ""}$${c.costDelta.toFixed(2)}`);
    L.push(`  耗时：${c.durationDelta >= 0 ? "+" : ""}${Math.round(c.durationDelta / 1000)} 秒`);
    L.push(`  工具调用：${c.toolsBefore} → ${c.toolsAfter}（${c.toolsAfter - c.toolsBefore >= 0 ? "+" : ""}${c.toolsAfter - c.toolsBefore}）`);
    for (const [tool, [b, a]] of Object.entries(c.toolBreakdown).sort()) {
        L.push(`    ${tool}: ${b} → ${a}（${a - b >= 0 ? "+" : ""}${a - b}）`);
    }
    const notes = commentary(c);
    if (notes.length > 0) {
        L.push("");
        L.push("  结论：");
        for (const n of notes) { L.push(`    ${n}`); }
    }
    return L.join("\n");
}

// ─── 预算回归 ────────────────────────────────────────────────────────────────

export interface BudgetRegression {
    testName: string;
    metric: "tools" | "turns";
    before: number;
    after: number;
    ratio: number;
}

/**
 * 工具调用或轮次比上次涨过 `ratioCap` 倍 = 预算回归。
 * 下限存在的意义:1→3 是三倍但毫无意义,不该报。
 * 倍数可用 `PARAX_BUDGET_RATIO` 覆盖。上次没数据的新用例跳过。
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

// ─── 收集器 ─────────────────────────────────────────────────────────────────

export class EvalCollector {
    private readonly tests: EvalTestEntry[] = [];
    private finalized = false;
    private readonly createdAt = Date.now();

    constructor(
        private readonly tier: EvalTier,
        private readonly dir: string = evalDir(),
        private readonly repoRoot: string = join(import.meta.dir, "..", ".."),
    ) {}

    /** 加一条,并**立刻**增量落盘 —— 跑一半崩了也留得住。 */
    add(entry: EvalTestEntry): void {
        this.tests.push(entry);
        this.savePartial();
    }

    /** 原子写增量文件(tmp + rename)。失败不致命:留痕是尽力而为,不该拖垮测试。 */
    private savePartial(): void {
        try {
            mkdirSync(this.dir, {recursive: true});
            const path = join(this.dir, `_partial-${this.tier}.json`);
            const tmp = `${path}.tmp`;
            writeFileSync(tmp, `${JSON.stringify(this.snapshot(true), null, 2)}\n`);
            renameSync(tmp, path);
        } catch { /* 尽力而为 */ }
    }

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
        if (partial) { return {...base, partial: true}; }
        return {...base, wallClockMs: Date.now() - this.createdAt};
    }

    /** 写正式文件、打印表格、自动与上次比。返回文件路径;没有用例时返回 null。 */
    finalize(): string | null {
        if (this.finalized || this.tests.length === 0) { return null; }
        this.finalized = true;

        const result = this.snapshot(false);
        mkdirSync(this.dir, {recursive: true});
        // 时间戳到**秒**,并且撞了就加序号。
        //
        // 参考实现是 `.slice(0, 15)`,只到**分钟** —— 同一分钟内跑两次,
        // 第二次直接覆盖第一次,而"跟上一次比"又恰好找不到被覆盖的那份,
        // 于是显示"第一次跑,没有可比对象"。实测复现过(端到端验接线时一次撞上)。
        // 它那边评测跑得稀疏所以没暴露;parax 一测就中,所以这里改深一级。
        const stamp = result.timestamp.replace(/[:.]/g, "").replace("T", "-").slice(0, 17);
        const safeBranch = result.branch.replace(/[^a-zA-Z0-9._-]/g, "-");
        const base = `${result.version}-${safeBranch}-${this.tier}-${stamp}`;
        let file = join(this.dir, `${base}.json`);
        for (let n = 2; existsSync(file); n++) { file = join(this.dir, `${base}-${n}.json`); }
        writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);

        process.stderr.write(`${formatSummary(result, file)}\n`);

        try {
            const prev = findPreviousRun(this.dir, this.tier, result.branch, file);
            if (prev && existsSync(prev)) {
                const before = JSON.parse(readFileSync(prev, "utf8")) as EvalResult;
                process.stderr.write(`${formatComparison(compareRuns(before, result, prev, file))}\n`);
            } else {
                process.stderr.write("\n第一次跑，没有可比对象。\n");
            }
        } catch (e) {
            process.stderr.write(`\n对比失败：${(e as Error).message}\n`);
        }
        return file;
    }
}

/** 一次跑的结果表。 */
export function formatSummary(r: EvalResult, file: string): string {
    const L: string[] = ["", `付费跑结果 — v${r.version} @ ${r.branch} (${r.gitSha}) — ${r.tier} 档`];
    L.push("═".repeat(72));
    for (const t of r.tests) {
        const name = t.name.length > 36 ? `${t.name.slice(0, 33)}...` : t.name.padEnd(36);
        const turns = t.usageReported === false
            ? "未知"
            : t.turnsUsed !== undefined ? `${t.turnsUsed}轮` : "";
        const cost = t.usageReported === false ? "用量未知" : `$${t.costUsd.toFixed(2)}`;
        const dur = t.durationMs ? `${Math.round(t.durationMs / 1000)}秒` : "";
        L.push(`  ${name} ${t.passed ? " 过 " : " 挂 "} ${cost.padStart(8)} ${turns.padStart(5)} ${dur.padStart(6)}`);
    }
    L.push("─".repeat(72));
    const totalCost = r.usageComplete === false ? "用量未知" : `$${r.totalCostUsd.toFixed(2)}`;
    L.push(`  合计：${r.passed}/${r.totalTests} 过    ${totalCost}    ${Math.round(r.totalDurationMs / 1000)} 秒`);
    L.push(`  已存：${file}`);
    return L.join("\n");
}
