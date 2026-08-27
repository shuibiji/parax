/**
 * @fileoverview 为尺寸预算超限提供带审计记录的临时放行
 */
import {appendFileSync, mkdirSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, join} from "node:path";

// 放行理由使用的环境变量
export const OVERRIDE_ENV = "PARAX_SIZE_BUDGET_OVERRIDE_REASON";

/**
 * 描述一条预算放行记录
 */
export interface BudgetOverrideEntry {
    // 被放行的预算门
    scope: string;
    // 用户提供的放行理由
    reason: string;
    // 上限和实测值等现场数据
    details?: Record<string, unknown>;
}

/**
 * 返回预算放行审计文件路径
 * @returns 审计文件路径
 */
export function auditPath(): string {
    const base = process.env["HOME"] ?? homedir();
    return join(base, ".parax", "analytics", "spend-overrides.jsonl");
}

/**
 * 读取并清理预算放行理由
 * @param env 进程环境变量
 * @returns 非空理由或 null
 */
export function overrideReason(env: NodeJS.ProcessEnv = process.env): string | null {
    const raw = env[OVERRIDE_ENV];
    if (typeof raw !== "string") {
        return null;
    }
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
}

/**
 * 追加一条预算放行审计记录
 * @param entry 放行记录
 */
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
        const path = auditPath();
        mkdirSync(dirname(path), {recursive: true});
        appendFileSync(path, line);
    } catch (error) {
        process.stderr.write(
            `[budget-override] cannot write audit record: ${(error as Error).message}\n`,
        );
    }
}

/**
 * 按环境理由决定是否放行并记录审计
 * @param entry 放行记录
 * @param env 进程环境变量
 * @returns 是否允许预算超限
 */
export function allowWithAudit(entry: BudgetOverrideEntry, env = process.env): boolean {
    const reason = overrideReason(env);
    if (!reason) {
        return false;
    }
    logBudgetOverride({...entry, reason});
    process.stderr.write(`[budget-override] allowed ${entry.scope}: ${reason}\n`);
    return true;
}
