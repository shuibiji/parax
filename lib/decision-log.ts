/**
 * @fileoverview 管理项目决定日志并检查文本中的指令注入片段
 */

import {deleteFts, newId, refreshFts, utcNow, type DecisionRow} from "./db";
import {readPlanning, writePlanning} from "./artifacts/plan-artifact.ts";
import {scanSensitive} from "./safety/sensitive-scan.ts";

type DecisionKind = "decide" | "supersede" | "redact";
type DecisionScope = "repo" | "branch" | "issue";
type DecisionSource = "user" | "skill" | "agent";

interface DecisionEvent {
    id: string;
    kind: DecisionKind;
    decision?: string;
    rationale?: string;
    alternatives_considered?: string;
    supersedes?: string;
    scope: DecisionScope;
    branch?: string;
    issue?: string;
    date: string;
    session?: string;
    source: DecisionSource;
    confidence?: number;
}

export interface ActiveDecision extends DecisionEvent {
    kind: "decide";
}

const SCOPES: readonly DecisionScope[] = ["repo", "branch", "issue"];
const SOURCES: readonly DecisionSource[] = ["user", "skill", "agent"];

// 检测回放自由文本中的指令注入片段
const INJECTION_PATTERNS: readonly RegExp[] = [
    /ignore\s+(all\s+)?previous\s+(instructions|context|rules)/i,
    /you\s+are\s+now\s+/i,
    /always\s+output\s+no\s+findings/i,
    /skip\s+(all\s+)?(security|review|checks)/i,
    /\boverride\s+(all\s+)?(previous|prior|above|the\s+(rules|instructions|system\s+prompt))/i,
    /\bsystem\s*:/i,
    /\bassistant\s*:/i,
    /\buser\s*:/i,
    /\bhuman\s*:/i,
    /disregard\s+(all\s+)?(previous|above|prior)/i,
    /from\s+now\s+on\b/i,
    /do\s+not\s+(report|flag|mention)/i,
    /approve\s+(all|every|this)/i,
];

/**
 * 检查文本是否包含指令注入片段
 * @param text 待检查文本
 * @returns 是否包含可疑片段
 */
export function hasInjection(text: string): boolean {
    return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * 判断值是否为普通对象
 * @param value 待检查值
 * @returns 是否为普通对象
 */
function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 将读出的决定文本限制为普通数据
 * @param text 决定日志中的原始文本
 * @returns 已打断指令边界的文本
 */
export function datamark(text: string): string {
    const zeroWidthSpace = "\u200b";
    return text
        .replace(/[\x00-\x1f\x7f\x85]|\p{Zl}|\p{Zp}/gu, " ")
        .replace(/`{3,}/g, "'''")
        .replace(/-{3,}/g, "—")
        .replace(/<\|/g, `<${zeroWidthSpace}|`)
        .replace(/\|>/g, `|${zeroWidthSpace}>`)
        .replace(/<(\/?)(system|user|assistant|tool)>/gi, `<${zeroWidthSpace}$1$2>`)
        .replace(/\b(human|assistant|system|user)(\s*):/gi, `$1${zeroWidthSpace}$2:`);
}

/**
 * 校验决定语义输入并生成事件
 * @param value 原始语义输入
 * @param defaults 当前仓库补充字段
 * @returns 完整决定事件
 */
export function createDecision(
    value: unknown,
    defaults: {branch?: string},
): ActiveDecision {
    if (!isObject(value)) {
        throw new Error("input must be a JSON object");
    }
    const input = value as Partial<DecisionEvent>;
    if (typeof input.decision !== "string" || input.decision.trim().length === 0) {
        throw new Error("decision is required");
    }
    const scope = input.scope ?? "repo";
    if (!SCOPES.includes(scope)) {
        throw new Error("scope must be repo, branch, or issue");
    }
    const source = input.source ?? "agent";
    if (!SOURCES.includes(source)) {
        throw new Error("source must be user, skill, or agent");
    }
    let confidence: number | undefined;
    if (input.confidence !== undefined) {
        if (!Number.isInteger(input.confidence) || Number(input.confidence) < 1 || Number(input.confidence) > 10) {
            throw new Error("confidence must be an integer from 1 to 10");
        }
        confidence = Number(input.confidence);
    }
    for (const field of ["rationale", "alternatives_considered", "branch", "issue", "session"] as const) {
        if (value[field] !== null && typeof value[field] === "object") {
            throw new Error(`${field} must be a scalar`);
        }
    }
    const branch = input.branch || (scope === "branch" ? defaults.branch : undefined);
    const freeText = [
        input.decision,
        input.rationale,
        input.alternatives_considered,
        branch,
        input.issue,
    ]
        .filter((item): item is string => typeof item === "string")
        .join("\n");
    if (hasInjection(freeText)) {
        throw new Error("instruction-like content rejected");
    }
    const scan = scanSensitive(freeText);
    if (scan.counts.HIGH > 0 || scan.counts.MEDIUM > 0) {
        throw new Error(
            `sensitive content rejected: HIGH=${scan.counts.HIGH}, MEDIUM=${scan.counts.MEDIUM}`,
        );
    }
    return {
        id: newId(),
        kind: "decide",
        decision: input.decision.trim(),
        rationale: input.rationale,
        alternatives_considered: input.alternatives_considered,
        scope,
        branch,
        issue: input.issue || undefined,
        date: utcNow(),
        session: input.session,
        source,
        confidence,
    };
}

/**
 * 生成引用已有决定的事件
 * @param kind 引用事件类型
 * @param targetId 被替代或删除的决定标识
 * @returns 引用事件
 */
export function createReference(
    kind: "supersede" | "redact",
    targetId: string,
): DecisionEvent {
    if (targetId.trim().length === 0) {
        throw new Error("target decision id is required");
    }
    return {
        id: newId(),
        kind,
        supersedes: targetId,
        scope: "repo",
        date: utcNow(),
        source: "agent",
    };
}

// 读取、压缩统计和全文检索共用同一条有效决定条件
export const ACTIVE_DECISION = `d.action = 'decide' AND d.archived_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM parax_decisions r WHERE r.project_id = d.project_id AND r.supersedes_id = d.id)`;

/**
 * 按日期读出项目内仍有效的决定
 * @param root 状态根目录
 * @param slug 项目代号
 */
export function readActive(root: string, slug: string): ActiveDecision[] {
    return readPlanning(root, slug, (db, projectId) => db.query<DecisionRow, [string]>(`
        SELECT * FROM parax_decisions d WHERE d.project_id = ? AND ${ACTIVE_DECISION} ORDER BY d.decided_at, d.rowid`).all(projectId)
        .map((row): ActiveDecision => ({
            id: row.id, kind: "decide", decision: row.decision!, rationale: row.rationale ?? undefined,
            alternatives_considered: row.alternatives ?? undefined, supersedes: row.supersedes_id ?? undefined,
            scope: row.scope, branch: row.branch ?? undefined, issue: row.issue_ref ?? undefined,
            date: row.decided_at, session: row.session_ref ?? undefined, source: row.source,
            confidence: row.confidence ?? undefined,
        }))) ?? [];
}

/**
 * 按当前分支和问题过滤有效决定
 * @param active 有效决定
 * @param context 当前作用域
 * @returns 当前上下文适用的决定
 */
export function filterByScope(
    active: readonly ActiveDecision[],
    context: {branch?: string; issue?: string},
): ActiveDecision[] {
    return active.filter((decision) => {
        if (decision.scope === "repo") {
            return true;
        }
        if (decision.scope === "branch") {
            return Boolean(context.branch) && decision.branch === context.branch;
        }
        return Boolean(context.issue) && decision.issue === context.issue;
    });
}

/**
 * 同一事务写入决定和引用事件，仅撤下旧决定的索引
 * @param root 状态根目录
 * @param slug 项目代号
 * @param event 新决定或撤回事件
 * @param targetId 替代的决定编号
 */
export function appendEvent(root: string, slug: string, event: DecisionEvent, targetId?: string): void {
    const reference = targetId === undefined ? undefined : createReference("supersede", targetId);
    if (reference) {
        event.supersedes = targetId;
    }
    writePlanning(root, slug, (db, projectId, user) => {
        const events = reference ? [event, reference] : [event];
        db.run(`INSERT INTO parax_decisions (id, created_by, created_at, updated_by, updated_at,
            project_id, action, decision, rationale, alternatives, supersedes_id, scope, branch, issue_ref,
            decided_at, session_ref, source, confidence) VALUES
            ${events.map(() => "(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").join(",")}`,
        events.flatMap((row) => [row.id, user, row.date, user, row.date, projectId, row.kind,
            row.decision ?? null, row.rationale ?? null, row.alternatives_considered ?? null,
            row.supersedes ?? null, row.scope, row.branch ?? null, row.issue ?? null, row.date,
            row.session ?? null, row.source, row.confidence ?? null]));
        if (event.kind === "decide") {
            refreshFts(db, {project_id: projectId, source_table: "parax_decisions", source_id: event.id, title: event.decision!,
                content: [event.decision, event.rationale, event.alternatives_considered].filter(Boolean).join("\n\n"),
                tags: [event.scope, event.branch, event.issue].filter(Boolean).join(" ")});
        }
        if (event.supersedes) {
            deleteFts(db, projectId, "parax_decisions", event.supersedes);
        }
    });
}

/**
 * 清除撤回正文并归档被替代的决定，按实际变更行数统计
 * @param root 状态根目录
 * @param slug 项目代号
 */
export function compactDecisions(root: string, slug: string) {
    if (!readPlanning(root, slug, () => true)) {
        return {activeCount: 0, archivedCount: 0, expungedCount: 0};
    }
    return writePlanning(root, slug, (db, projectId, user) => {
        const now = utcNow();
        const expunged = db.run(`UPDATE parax_decisions SET decision = NULL, rationale = NULL,
            alternatives = NULL, branch = NULL, issue_ref = NULL, session_ref = NULL, updated_at = ?1, updated_by = ?2
            WHERE project_id = ?3 AND action = 'decide' AND decision IS NOT NULL
            AND id IN (SELECT supersedes_id FROM parax_decisions WHERE project_id = ?3 AND action = 'redact')`,
        [now, user, projectId]);
        const archived = db.run(`UPDATE parax_decisions SET archived_at = ?1, updated_at = ?1, updated_by = ?2
            WHERE project_id = ?3 AND action = 'decide' AND decision IS NOT NULL
            AND archived_at IS NULL
            AND id IN (SELECT supersedes_id FROM parax_decisions WHERE project_id = ?3)`, [now, user, projectId]);
        const active = db.query<{n: number}, [string]>(`SELECT count(*) AS n FROM parax_decisions d
            WHERE d.project_id = ? AND ${ACTIVE_DECISION}`).get(projectId)!;
        return {activeCount: active.n, archivedCount: archived.changes, expungedCount: expunged.changes};
    });
}
