/**
 * @fileoverview 实时查询工具版本，首次保存时播种模型字典，手动刷新时迁移复核选择
 */
import type {Database} from "bun:sqlite";
import {readFileSync} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";
import {AGENT_NAMES, DEFAULT_EXTERNAL_AGENT, runtimeBinEnv, spawnWithTimeout, type AgentName} from "./driver";
import {
    ensureLocalIdentity, newId, utcNow, withParaxDbReadOnly, withTransaction,
    type AgentRow, type AgentModelRow, type AgentModelEffortRow,
} from "../db";

const displayNames = {claude: "Claude Code", codex: "Codex", agy: "Antigravity (AGY)"};
const effortOrder = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"];

/**
 * 按字典索引的规则比较模型代码和档位名
 * @param value 模型代码或档位名
 */
function key(value: string): string {
    return value.trim().toLowerCase();
}

/**
 * 按推理强度从低到高排列，未列出的新档位放在末尾
 * @param left 左侧档位
 * @param right 右侧档位
 */
export function compareEfforts(left: string, right: string): number {
    const a = effortOrder.indexOf(key(left));
    const b = effortOrder.indexOf(key(right));
    return (a < 0 ? effortOrder.length : a) - (b < 0 ? effortOrder.length : b);
}

/**
 * 只执行版本或清单命令，区分未安装和运行失败
 * @param agent 工具名
 * @param command 查询参数
 * @param env 调用环境
 */
function queryCli(agent: AgentName, command: "--version" | "models", env: NodeJS.ProcessEnv) {
    const childEnv = runtimeBinEnv(env);
    if (!Bun.which(agent, {PATH: childEnv.PATH})) {
        return null;
    }
    if (agent === "claude") {
        delete childEnv.CLAUDECODE;
        delete childEnv.CLAUDE_CODE_ENTRYPOINT;
    }
    const timeoutMs = command === "--version" ? 5_000 : 15_000;
    const child = spawnWithTimeout([agent, command], {repoRoot: process.cwd(), prompt: "", timeoutMs}, childEnv);
    let error: string | null = null;
    if (child.timedOut) {
        error = `${agent} ${command} timed out after ${timeoutMs}ms`;
    } else if (child.unavailable || child.exitCode !== 0) {
        error = child.stderr.trim() || `${agent} ${command} exited with code ${child.exitCode}`;
    }
    return {stdout: child.stdout, error};
}

/**
 * 实时查询单家工具版本，不查登录状态
 * @param agent 工具名
 * @param env 调用环境
 */
export function probeAgentVersion(agent: AgentName, env = process.env) {
    const result = queryCli(agent, "--version", env);
    if (!result || result.error) {
        return {agent, installed: !!result, version: null, error: result?.error ?? null};
    }
    const version = result.stdout.match(/\d+\.\d+\.\d+(?:[-+][\w.-]+)?/)?.[0] || result.stdout.trim().split(/\r?\n/)[0]?.trim();
    return {agent, installed: true, version: version || null, error: version ? null : `Could not parse ${agent} version`};
}

interface Model {
    code: string;
    display_name: string;
    efforts: string[];
    defaultEffort?: string;
}

interface CachedModel {
    slug: string;
    display_name?: string;
    visibility: string;
    priority?: number;
    supported_reasoning_levels: {effort: string}[];
    default_reasoning_level?: string;
}

// 每家首项为推荐模型，只有首播缺本机来源时才用后两份清单
const bundled: Record<AgentName, Model[]> = {
    claude: ["claude-opus-5", "claude-sonnet-5-5"].map(code => ({
        code, display_name: code, efforts: ["low", "medium", "high", "xhigh", "max"],
    })),
    codex: [{code: "gpt-6.3-astra", display_name: "GPT-6.3 Astra", efforts: ["low", "medium", "high", "xhigh"]}],
    agy: [{code: "orchestrator", display_name: "Orchestrator", efforts: []}],
};

/**
 * 读取 Codex 的可选模型和各自支持的档位
 * @param env 缓存目录与用户目录
 */
function codexModels(env: NodeJS.ProcessEnv): Model[] {
    const home = env.HOME || env.USERPROFILE || homedir();
    const file = join(env.CODEX_HOME?.trim() || join(home, ".codex"), "models_cache.json");
    const {models}: {models: CachedModel[]} = JSON.parse(readFileSync(file, "utf8"));
    const listed = models.filter(model => {
        if (typeof model.visibility !== "string") {
            throw new Error(`Invalid visibility for ${model.slug}`);
        }
        return model.visibility === "list";
    });
    const candidates = listed.length ? listed : models.filter(model => model.slug?.trim() && key(model.slug) !== "codex-auto-review");
    for (const model of candidates) {
        if (model.priority !== undefined && !Number.isFinite(model.priority)) {
            throw new Error(`Invalid priority for ${model.slug}`);
        }
    }
    return candidates.sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity)).map(model => ({
        code: model.slug.trim(), display_name: model.display_name?.trim() || model.slug.trim(),
        efforts: model.supported_reasoning_levels.map(level => level.effort.trim()),
        defaultEffort: key(model.default_reasoning_level ?? ""),
    }));
}

/**
 * 读取 AGY 的制表符清单，已锁定档位的变体不再提供档位选择
 * @param env 调用环境
 */
function agyModels(env: NodeJS.ProcessEnv): Model[] {
    const result = queryCli("agy", "models", env);
    if (!result || result.error) {
        throw new Error(result?.error ?? "CLI not found on PATH");
    }
    const models: Model[] = [];
    for (const line of result.stdout.split("\n")) {
        const [raw, display] = line.split("\t");
        const code = raw!.trim();
        if (code) {
            const fixed = /(?:^|-)orchestrator(?:$|-)/i.test(code) || /-(none|minimal|low|medium|high|xhigh|max)$/i.test(code);
            models.push({
                code, display_name: display?.trim() || code,
                efforts: fixed ? [] : ["none", "low", "medium", "high", "xhigh", "max"],
            });
        }
    }
    return models;
}

/**
 * 按同组规范名排除空值和重复项
 * @param names 模型代码或档位名
 * @param agent 所属工具
 * @param group 分组名称
 */
function checkedKeys(names: string[], agent: AgentName, group: string) {
    const keys = names.map(key);
    if (keys.includes("")) {
        throw new Error(`${agent}: Empty ${group}`);
    }
    if (new Set(keys).size !== keys.length) {
        throw new Error(`${agent}: Duplicate ${group}`);
    }
    return keys;
}

/**
 * 在事务外备齐单家清单，用唯一位置标记各组推荐项
 * @param agent 工具名
 * @param env 调用环境
 * @param allowFallback 首播时允许缺来源的工具使用随包清单
 */
function loadCatalog(agent: AgentName, env: NodeJS.ProcessEnv, allowFallback: boolean) {
    /**
     * 首播时按来源决定是否改用随包清单
     * @param error 读取失败或清单为空的原因
     */
    function fallback(error: unknown): Model[] {
        if (!allowFallback || (agent === "codex" && (error as NodeJS.ErrnoException).code !== "ENOENT")) {
            throw new Error(`${agent}: ${(error as Error).message}`, {cause: error});
        }
        return bundled[agent];
    }

    let models: Model[];
    try {
        if (agent === "codex") {
            models = codexModels(env);
        } else if (agent === "agy") {
            models = agyModels(env);
        } else {
            models = bundled.claude;
        }
    } catch (error) {
        models = fallback(error);
    }
    if (!models.length) {
        models = fallback(new Error("Empty model list"));
    }
    checkedKeys(models.map(model => model.code), agent, "model code");
    return {agent, models: models.map((model, i) => {
        const keys = checkedKeys(model.efforts, agent, `effort for ${model.code}`);
        const preferred = keys.indexOf(model.defaultEffort ?? "");
        const index = preferred >= 0 ? preferred : Math.max(0, keys.indexOf("medium"));
        return {code: model.code, display_name: model.display_name, is_default: Number(i === 0),
            efforts: model.efforts.map((effort, j) => ({effort, is_default: Number(j === index)}))};
    })};
}

// 清单只携带候选和推荐标记，手选状态由路由提供
export interface AgentCatalog {
    agent: AgentName;
    models: Array<{
        id?: string;
        code: string;
        display_name: string;
        is_default: number;
        efforts: Array<{id?: string; effort: string; is_default: number}>;
    }>;
}

/**
 * 备齐首播或主动刷新所需的清单
 * @param scope 主动刷新范围，首播时留空
 * @param seeded 三家字典是否已就绪
 * @param env 清单来源的调用环境
 */
export function prepareAgentCatalog(scope: AgentName | "all" | undefined, seeded: boolean, env = process.env) {
    const targets = scope && scope !== "all" && seeded ? [scope] : AGENT_NAMES;
    return targets.map(agent => loadCatalog(agent, env, scope !== "all" && scope !== agent));
}

/**
 * 读取当前连接的候选与主键，供展示和按名称保存复核选择
 * @param db 字典所在连接
 */
export function readAgentCatalog(db: Database) {
    const models = db.query<AgentModelRow & {agent: AgentName}, []>(`SELECT a.code AS agent, m.id, m.code, m.display_name, m.is_default
        FROM parax_agent_models m JOIN parax_agents a ON a.id = m.agent_id ORDER BY m.is_default DESC, m.code`).all();
    const efforts = db.query<AgentModelEffortRow, []>("SELECT id, agent_model_id, effort, is_default FROM parax_agent_model_efforts").all();
    return AGENT_NAMES.map(agent => ({
        agent,
        models: models.filter(row => row.agent === agent).map(({id, code, display_name, is_default}) => ({
            id, code, display_name, is_default,
            efforts: efforts.filter(row => row.agent_model_id === id)
                .map(level => ({id: level.id, effort: level.effort, is_default: level.is_default}))
                .sort((a, b) => compareEfforts(a.effort, b.effort)),
        })),
    })).filter(list => list.models.length);
}

/**
 * 按归属和名称复用主键，留下待删除的旧行供迁移后清理
 * @param db 写连接
 * @param catalog 事务外备好的清单
 * @param id 已有或预分配的工具主键
 */
function matchCatalog(db: Database | null, catalog: AgentCatalog, id: string) {
    const previous = db?.query<AgentModelRow, [string]>("SELECT * FROM parax_agent_models WHERE agent_id = ?").all(id) ?? [];
    const levels = db?.query<AgentModelEffortRow, [string]>(`SELECT e.* FROM parax_agent_model_efforts e
        JOIN parax_agent_models m ON e.agent_model_id = m.id WHERE m.agent_id = ?`).all(id) ?? [];
    const models = catalog.models.map(model => {
        const old = previous.find(row => key(row.code) === key(model.code));
        const modelId = old?.id ?? newId();
        const efforts = model.efforts.map(level => {
            const prior = levels.find(row => row.agent_model_id === modelId && key(row.effort) === key(level.effort));
            const updated = prior && (prior.effort !== level.effort || prior.is_default !== level.is_default);
            return {...level, old: prior, id: prior?.id ?? newId(), updated};
        });
        const updated = old && (old.code !== model.code || old.display_name !== model.display_name || old.is_default !== model.is_default);
        return {...model, old, id: modelId, efforts, updated, defaultEffort: efforts.find(row => row.is_default)};
    });
    const efforts = models.flatMap(model => model.efforts);
    const removedModels = previous.filter(row => !models.some(model => model.id === row.id));
    const removedEfforts = levels.filter(row => !efforts.some(level => level.id === row.id));
    return {
        agent: catalog.agent, id, previous, levels, models, removedModels, removedEfforts,
        modelCounts: {
            added: models.filter(row => !row.old).length,
            updated: models.filter(row => row.updated).length,
            deleted: removedModels.length,
        },
        effortCounts: {
            added: efforts.filter(row => !row.old).length,
            updated: efforts.filter(row => row.updated).length,
            deleted: removedEfforts.length,
        },
    };
}

type Group = ReturnType<typeof matchCatalog>;

/**
 * 先让出唯一推荐位，再按原始行判断实际变化
 * @param db 写连接
 * @param group 单家模型差集
 * @param userId 修改人
 * @param now 本次刷新时间
 */
function writeModels(db: Database, group: Group, userId: string, now: string) {
    const {models} = group;
    db.run("UPDATE parax_agent_models SET is_default = 0 WHERE agent_id = ? AND is_default = 1 AND id <> ?",
        [group.id, models[0]!.id]);
    for (const {id, old, code, display_name, is_default, updated} of models) {
        if (!old) {
            db.run("INSERT INTO parax_agent_models VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, ?6, ?7)",
                [id, userId, now, group.id, code, display_name, is_default]);
        } else if (updated) {
            db.run(`UPDATE parax_agent_models SET code = ?, display_name = ?, is_default = ?, updated_by = ?, updated_at = ?
                WHERE id = ?`, [code, display_name, is_default, userId, now, id]);
        }
    }
}

/**
 * 逐模型切换推荐档位，旧档位保留到宿主改选后
 * @param db 写连接
 * @param group 单家档位差集
 * @param userId 修改人
 * @param now 本次刷新时间
 */
function writeEfforts(db: Database, group: Group, userId: string, now: string) {
    for (const model of group.models) {
        if (model.defaultEffort) {
            db.run("UPDATE parax_agent_model_efforts SET is_default = 0 WHERE agent_model_id = ? AND is_default = 1 AND id <> ?",
                [model.id, model.defaultEffort.id]);
        }
        for (const {id, old, effort, is_default, updated} of model.efforts) {
            if (!old) {
                db.run("INSERT INTO parax_agent_model_efforts VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, ?6)",
                    [id, userId, now, model.id, effort, is_default]);
            } else if (updated) {
                db.run(`UPDATE parax_agent_model_efforts SET effort = ?, is_default = ?, updated_by = ?, updated_at = ?
                    WHERE id = ?`, [effort, is_default, userId, now, id]);
            }
        }
    }
}

/**
 * 只迁移原本指向这一家的宿主，换模型时按档位名查新主键
 * @param group 刷新前后的模型与档位
 * @param hosts 刷新前的宿主选择
 * @param write 预览时省略写连接和审计信息
 */
function migrateRoutes(group: Group, hosts: AgentRow[], write?: {db: Database; userId: string; now: string}) {
    const migrations = [];
    for (const host of hosts) {
        const old = group.previous.find(row => row.id === host.review_model_id);
        if (!old) {
            continue;
        }
        const oldEffort = group.levels.find(row => row.id === host.review_effort_id);
        const retained = group.models.find(row => row.id === old.id);
        const modelManual = retained ? host.review_model_manual : 0;
        const model = modelManual ? retained! : group.models[0]!;
        const manual = retained && host.review_effort_manual && oldEffort
            ? model.efforts.find(row => key(row.effort) === key(oldEffort.effort)) : undefined;
        const effort = manual ?? model.defaultEffort;
        const effortId = effort?.id ?? null;
        if (model.id === old.id && effortId === host.review_effort_id) {
            continue;
        }
        const effortManual = manual ? 1 : 0;
        write?.db.run(`UPDATE parax_agents SET review_model_id = ?, review_effort_id = ?, review_model_manual = ?,
            review_effort_manual = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
        [model.id, effortId, modelManual, effortManual, write.userId, write.now, host.id]);
        migrations.push({
            host: host.code,
            from: {
                model: old.code, effort: oldEffort?.effort ?? null,
                modelManual: host.review_model_manual, effortManual: host.review_effort_manual,
            },
            to: {model: model.code, effort: effort?.effort ?? null, modelManual, effortManual},
        });
    }
    return migrations;
}

/**
 * 用只读快照预览清单变化与引用迁移，冷库只计算新增项
 * @param root 状态根目录
 * @param catalogs 已拉取的刷新候选
 */
export function previewAgentCatalog(root: string, catalogs: AgentCatalog[]) {
    /**
     * 用当前字典计算本次刷新差集
     * @param db 字典快照，未播种时可为空
     */
    const preview = (db: Database | null) => {
        const hosts = db?.query<AgentRow, []>("SELECT * FROM parax_agents").all() ?? [];
        return catalogs.map(list => {
            const group = matchCatalog(db, list, hosts.find(row => row.code === list.agent)?.id ?? newId());
            return {agent: list.agent, models: group.modelCounts, efforts: group.effortCounts, migrations: migrateRoutes(group, hosts)};
        });
    };
    return withParaxDbReadOnly(root, (db, version) => preview(version === 2 ? null : db), "snapshot") ?? preview(null);
}

/**
 * 整批写入模型和档位，绑定宿主后再按外键顺序清理旧行
 * @param db 写连接
 * @param catalogs 已全部获取并校验的清单
 */
function applyCatalogs(db: Database, catalogs: AgentCatalog[]) {
    return withTransaction(db, () => {
        const {userId} = ensureLocalIdentity(db);
        const now = utcNow();
        const hosts = db.query<AgentRow, []>("SELECT * FROM parax_agents").all();
        const groups = catalogs.map(list => matchCatalog(db, list, hosts.find(row => row.code === list.agent)?.id ?? newId()));
        for (const group of groups) {
            writeModels(db, group, userId, now);
        }
        for (const group of groups) {
            writeEfforts(db, group, userId, now);
        }
        if (!hosts.length) {
            for (const {agent, id} of groups) {
                const target = groups.find(group => group.agent === DEFAULT_EXTERNAL_AGENT[agent])!.models[0]!;
                db.run("INSERT INTO parax_agents VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, ?6, ?7, 0, 0)",
                    [id, userId, now, agent, displayNames[agent], target.id, target.defaultEffort?.id ?? null]);
            }
        }
        const results = groups.map(group => ({agent: group.agent, models: group.modelCounts, efforts: group.effortCounts,
            migrations: migrateRoutes(group, hosts, {db, userId, now})}));
        for (const group of groups) {
            for (const row of group.removedEfforts) {
                db.run("DELETE FROM parax_agent_model_efforts WHERE id = ?", [row.id]);
            }
        }
        for (const group of groups) {
            for (const row of group.removedModels) {
                db.run("DELETE FROM parax_agent_models WHERE id = ?", [row.id]);
            }
        }
        return results;
    });
}

/**
 * 判断三家字典是否已经播种
 * @param db 字典所在连接
 */
function hasCatalog(db: Database): boolean {
    return !!db.query("SELECT 1 WHERE (SELECT count(*) FROM parax_agents) = 3 AND EXISTS (SELECT 1 FROM parax_agent_models)").get();
}

/**
 * 首次保存复核选择时一次播种三家字典
 * @param db 写连接
 * @param env 清单来源的调用环境
 * @param prepared 确认前备好的首播清单
 */
export function ensureAgentCatalog(db: Database, env = process.env, prepared?: AgentCatalog[]): void {
    if (!hasCatalog(db)) {
        applyCatalogs(db, prepared ?? prepareAgentCatalog(undefined, false, env));
    }
}

/**
 * 手动刷新指定工具，空库时一并补齐其余工具
 * @param db 写连接
 * @param scope 本次要求刷新成功的工具范围
 * @param env 清单来源的调用环境
 * @param prepared 事务外拉取的刷新清单
 */
export function refreshAgentCatalog(db: Database, scope: AgentName | "all" = "all", env = process.env, prepared?: AgentCatalog[]) {
    return applyCatalogs(db, prepared ?? prepareAgentCatalog(scope, hasCatalog(db), env));
}
