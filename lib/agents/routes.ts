/**
 * @fileoverview 读写各宿主的外部复核目标和可选覆盖
 */
import type {Database} from "bun:sqlite";
import {AGENT_NAMES, DEFAULT_EXTERNAL_AGENT, resolveExternalAgent, type AgentName} from "./driver";
import {ensureLocalIdentity, utcNow, withParaxDbReadOnly, withTransaction, type AgentRow} from "../db";

interface ExternalRoute {
    host: AgentName;
    target: AgentName;
    model: string | null;
    effort: string | null;
}

/**
 * 按宿主列出复核选择，缺库和空字典沿用跨家默认值
 * @param stateRoot 状态根目录
 */
export function readExternalRoutes(stateRoot: string): ExternalRoute[] {
    const rows = withParaxDbReadOnly(stateRoot, db => db.query<ExternalRoute, []>(`SELECT h.code AS host,
        t.code AS target, m.code AS model, h.review_effort AS effort FROM parax_agents h
        JOIN parax_agents t ON t.id = h.review_target_agent_id
        LEFT JOIN parax_agent_models m ON m.id = h.review_model_id`).all(), "snapshot");
    return AGENT_NAMES.map(host => rows?.find(row => row.host === host) ?? {
        host, target: DEFAULT_EXTERNAL_AGENT[host], model: null, effort: null,
    });
}

/**
 * 解析单家复核目标，只传用户手选的参数
 * @param stateRoot 状态根目录
 * @param host 发起复核的宿主
 */
export function resolveExternalRoute(stateRoot: string, host: string) {
    const route = readExternalRoutes(stateRoot).find(row => row.host === host);
    if (!route) {
        throw new Error(`Unknown host: ${host}`);
    }
    return {
        target: route.target,
        ...(route.model ? {model: route.model} : {}),
        ...(route.effort ? {effort: route.effort} : {}),
    };
}

/**
 * 已知档位按候选名匹配，能力未知时保留用户输入
 * @param effort 指定的档位
 * @param model 手选模型的档位信息
 */
export function reviewEffort(effort: string | null, model?: {code: string; effort_fixed: number; efforts: {effort: string}[]}) {
    if (effort === null) {
        return null;
    }
    if (!effort || /[\s\p{Cc}"'`]/u.test(effort)) {
        throw new Error(`Invalid reasoning effort "${effort}"`);
    }
    const level = model?.efforts.find(row => row.effort.toLowerCase() === effort.toLowerCase());
    if (model && (model.effort_fixed || (model.efforts.length && !level))) {
        throw new Error(`Unknown effort for ${model.code}: ${effort}`);
    }
    return level?.effort ?? effort;
}

/**
 * 在写事务中校验模型归属和档位，空值交给目标工具决定
 * @param db 字典所在的写连接
 * @param host 发起复核的宿主
 * @param target 复核工具
 * @param selection 模型和档位覆盖
 */
export function setExternalRoute(db: Database, host: string, target: string,
    selection?: Pick<AgentRow, "review_model_id" | "review_effort">) {
    resolveExternalAgent(host, target);
    withTransaction(db, () => {
        const agent = db.query<{id: string}, [string]>("SELECT id FROM parax_agents WHERE code = ?").get(target);
        if (!agent) {
            throw new Error(`Missing review target: ${target}`);
        }
        const id = selection?.review_model_id ?? null;
        let model;
        if (id !== null) {
            const row = db.query<{code: string; effort_fixed: number}, [string, string]>(
                "SELECT code, effort_fixed FROM parax_agent_models WHERE id = ? AND agent_id = ?").get(id, agent.id);
            if (!row) {
                throw new Error(`Review model does not belong to ${target}`);
            }
            model = {...row, efforts: db.query<{effort: string}, [string]>(
                "SELECT effort FROM parax_agent_model_efforts WHERE agent_model_id = ?").all(id)};
        }
        const effort = reviewEffort(selection?.review_effort ?? null, model);
        const {userId} = ensureLocalIdentity(db);
        db.run(`UPDATE parax_agents SET review_target_agent_id = ?, review_model_id = ?, review_effort = ?,
            updated_by = ?, updated_at = ? WHERE code = ?`, [agent.id, id, effort, userId, utcNow(), host]);
    });
}
