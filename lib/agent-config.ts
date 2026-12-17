/**
 * @fileoverview 读写跨家复核路由和当前用户的并发上限
 */
import type {Database} from "bun:sqlite";
import {AGENT_NAMES, DEFAULT_EXTERNAL_AGENT, resolveExternalAgent, type AgentName} from "./agents";
import {
    ensureLocalIdentity, newId, utcNow, withParaxDbReadOnly, withTransaction,
    type AgentRow, type AgentModelRow, type AgentModelEffortRow, type UserConfigRow,
} from "./db";

// 清单中的候选值与实际传给工具的覆盖参数分开处理
interface ReviewRoute {
    host: AgentName;
    target: AgentName;
    model: string | null;
    effort: string | null;
    modelManual: AgentRow["review_model_manual"];
    effortManual: AgentRow["review_effort_manual"];
}

/**
 * 按宿主列出复核选择，缺库、旧版单库和空字典沿用静态跨家默认值
 * @param stateRoot 状态根目录
 */
export function readReviewRoutes(stateRoot: string): ReviewRoute[] {
    const rows = withParaxDbReadOnly(stateRoot, (db, version) => {
        if (version === 2) {
            return [];
        }
        return db.query<ReviewRoute, []>(`SELECT h.code AS host, t.code AS target, m.code AS model, e.effort,
            h.review_model_manual AS modelManual, h.review_effort_manual AS effortManual
            FROM parax_agents h JOIN parax_agent_models m ON m.id = h.review_model_id
            JOIN parax_agents t ON t.id = m.agent_id
            LEFT JOIN parax_agent_model_efforts e ON e.id = h.review_effort_id`).all();
    }, "snapshot");
    return AGENT_NAMES.map(host => rows?.find(row => row.host === host) ?? {
        host, target: DEFAULT_EXTERNAL_AGENT[host], model: null, effort: null, modelManual: 0, effortManual: 0,
    });
}

/**
 * 解析单家复核目标，只传用户手选的参数
 * @param stateRoot 状态根目录
 * @param host 发起复核的宿主
 */
export function resolveReviewRoute(stateRoot: string, host: string) {
    const route = readReviewRoutes(stateRoot).find(row => row.host === host);
    if (!route) {
        throw new Error(`Unknown host: ${host}`);
    }
    return {
        target: route.target,
        ...(route.modelManual && route.model ? {model: route.model} : {}),
        ...(route.effortManual && route.effort ? {effort: route.effort} : {}),
    };
}

// 刷新和手选共用同一组路由字段
type ReviewSelection = Pick<AgentRow, "review_model_id" | "review_effort_id" | "review_model_manual" | "review_effort_manual">;

/**
 * 在写事务中按模型实际归属排除自审，省略选择时跟随目标工具
 * @param db 字典所在的写连接
 * @param host 发起复核的宿主
 * @param target 复核工具
 * @param selection 模型、档位及各自的手选标记
 */
export function setReviewRoute(db: Database, host: string, target: string, selection?: ReviewSelection): void {
    resolveExternalAgent(host, target);
    withTransaction(db, () => {
        const source = db.query<Pick<AgentRow, "id">, [string]>("SELECT id FROM parax_agents WHERE code = ?").get(host);
        const model = db.query<Pick<AgentModelRow, "id" | "agent_id"> & {target: AgentName}, [string]>(
            `SELECT m.id, m.agent_id, a.code AS target FROM parax_agent_models m JOIN parax_agents a ON a.id = m.agent_id
            WHERE ${selection ? "m.id = ?" : "a.code = ? AND m.is_default = 1"}`,
        ).get(selection ? selection.review_model_id : target);
        if (!source || !model) {
            throw new Error(`Missing host or review model for ${host}: ${target}`);
        }
        if (source.id === model.agent_id) {
            throw new Error(`Self-review is forbidden for ${host}`);
        }
        if (model.target !== target) {
            throw new Error(`Review model does not belong to ${target}`);
        }
        const effort = db.query<Pick<AgentModelEffortRow, "id">, [string, string | null | number]>(
            `SELECT id FROM parax_agent_model_efforts WHERE agent_model_id = ? AND ${selection ? "id" : "is_default"} = ?`,
        ).get(model.id, selection ? selection.review_effort_id : 1);
        if (selection && !effort && (selection.review_effort_id !== null || selection.review_effort_manual)) {
            throw new Error(`Invalid review effort for model ${model.id}`);
        }
        const {userId} = ensureLocalIdentity(db);
        db.run(`UPDATE parax_agents SET review_model_id = ?, review_effort_id = ?, review_model_manual = ?,
            review_effort_manual = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
        [model.id, effort?.id ?? null, selection?.review_model_manual ?? 0, selection?.review_effort_manual ?? 0, userId, utcNow(), source.id]);
    });
}

/**
 * 只读当前用户的并发上限
 * @param stateRoot 状态根目录
 */
export function readMaxConcurrency(stateRoot: string): number {
    return withParaxDbReadOnly(stateRoot, db => db.query<Pick<UserConfigRow, "max_concurrency">, []>(
        `SELECT max_concurrency FROM parax_user_configs
        WHERE user_id = (SELECT state_value FROM parax_local_state WHERE state_key = 'current_user_id')`,
    ).get()?.max_concurrency, "snapshot") ?? 4;
}

/**
 * 设置当前用户的并发上限，保留其他偏好和显式键
 * @param db 写连接
 * @param limit 并发上限
 */
export function setMaxConcurrency(db: Database, limit: number): void {
    if (!Number.isInteger(limit) || limit <= 0) {
        throw new Error("Concurrency must be a positive integer");
    }
    withTransaction(db, () => {
        const {userId} = ensureLocalIdentity(db);
        db.run(`INSERT INTO parax_user_configs (id, created_by, created_at, updated_by, updated_at, user_id, max_concurrency)
            VALUES (?1, ?2, ?3, ?2, ?3, ?2, ?4) ON CONFLICT(user_id) DO UPDATE SET
            max_concurrency = excluded.max_concurrency, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        [newId(), userId, utcNow(), limit]);
    });
}
