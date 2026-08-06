/**
 * @fileoverview 预算超标的放行阀 + 审计落账。
 *
 * ## 为什么要有放行阀
 *
 * 硬上限没有出口,在运维上是敌意的:正当的功能增加、新增技能、散文改写都可能
 * 顶到上限,而当场没人有权放行,结果就是**把上限调高**——上限一旦被随手调高,
 * 它就再也拦不住任何东西了。
 *
 * ## 为什么放行必须落账
 *
 * 有出口没有账,等于人人放行、门形同虚设。落账这一半是让放行**留痕可查**:
 * 谁放的、为什么、当时的数字是多少。
 *
 * 两半缺一不可 —— 这是参照实现 `test/helpers/budget-override.ts` 的原话
 * （"a hard cap with no escape valve becomes operationally hostile … an escape
 * valve with no audit becomes 'everyone overrides everything and we lose the
 * gate.'"）。本文件是 parax 的同构实现。
 *
 * ## 写到哪
 *
 * `~/.parax/analytics/spend-overrides.jsonl`,只追加。
 * 走 `homedir()`,与 `bin/parax-config.ts:44-47` 展开 `~` 的方式一致 ——
 * 测试跑它必须先把 HOME 指到临时目录,否则会写进用户真配置。
 *
 * ## 写失败不许让测试挂
 *
 * 落账是旁路。磁盘满、目录只读都不该把一次**本来要放行**的判定翻成失败 ——
 * 那会让人为了跑通而去删掉放行阀本身。写不进去就打一行警告,判定照旧。
 */
import {appendFileSync, mkdirSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, join} from "node:path";

/** 放行阀的环境变量名。设了非空值才放行,值本身就是理由。 */
export const OVERRIDE_ENV = "PARAX_SIZE_BUDGET_OVERRIDE_REASON";

export interface BudgetOverrideEntry {
    /** 哪道门被放行的,如 "parity-corpus" / "parity-catalog"。 */
    scope: string;
    /** 用户给的理由,取自环境变量。 */
    reason: string;
    /** 当时的数字:上限、实测值、前后对比。 */
    details?: Record<string, unknown>;
}

/**
 * 先读 `process.env.HOME`,取不到才退回 `homedir()`。
 *
 * **实测（2026-08-06）:`homedir()` 在进程启动时就把家目录定死了,同一进程里改
 * `process.env.HOME` 它不认。** 起新进程时 HOME 是临时目录则它认 —— 所以本仓
 * 那套"起子进程 + 隔离 HOME"的做法依然有效,失效的只有进程内改 HOME。
 *
 * 本模块是测试里就地调的,不起子进程,所以必须自己读 HOME,否则单测会写进
 * 用户真的 `~/.parax`。POSIX 上新进程里两者本就相同,production 行为不变。
 */
export function auditPath(): string {
    const base = process.env["HOME"] ?? homedir();
    return join(base, ".parax", "analytics", "spend-overrides.jsonl");
}

/**
 * 取放行理由。没设、或设成空白 → null（不放行）。
 *
 * 空白也算没设:`PARAX_SIZE_BUDGET_OVERRIDE_REASON=" "` 不该能放行一道门 ——
 * 那等于无理由放行,审计轨迹里留下一条空记录,比没有还坏。
 */
export function overrideReason(env: NodeJS.ProcessEnv = process.env): string | null {
    const raw = env[OVERRIDE_ENV];
    if (typeof raw !== "string") { return null; }
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
}

/** 落一条账。写失败只警告,不抛。 */
export function logBudgetOverride(entry: BudgetOverrideEntry): void {
    const line = `${JSON.stringify({
        timestamp: new Date().toISOString(),
        scope: entry.scope,
        reason: entry.reason,
        details: entry.details ?? {},
        ci: process.env["CI"] === "true",
        branch: process.env["GITHUB_REF_NAME"] ?? process.env["CI_COMMIT_REF_NAME"] ?? "unknown",
        commit: process.env["GITHUB_SHA"]?.slice(0, 8)
            ?? process.env["CI_COMMIT_SHORT_SHA"] ?? "unknown",
    })}\n`;
    try {
        const p = auditPath();
        mkdirSync(dirname(p), {recursive: true});
        appendFileSync(p, line);
    } catch (err) {
        process.stderr.write(
            `[budget-override] 审计落账写不进去: ${(err as Error).message}\n`,
        );
    }
}

/**
 * 一道门的统一收口:超标了就问放行阀。
 *
 * 返回 `true` = 放行（已落账）;`false` = 不放行,调用方该让测试红。
 * 没超标根本不该调它。
 */
export function allowWithAudit(entry: BudgetOverrideEntry, env = process.env): boolean {
    const reason = overrideReason(env);
    if (!reason) { return false; }
    logBudgetOverride({...entry, reason});
    process.stderr.write(`[budget-override] 已放行 ${entry.scope}：${reason}\n`);
    return true;
}
