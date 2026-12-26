/**
 * @fileoverview 查询工具版本和模型，按工具更新自动候选并保留有效的复核选择
 */
import type {Database} from "bun:sqlite";
import {readFileSync} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";
import type * as hosts from "../../hosts";
import {codexHomeDir, hostConfigRoot} from "../platform/skill-routing-files";
import {stripClaudeParentEnv} from "./claude";
import {AGENT_NAMES, DEFAULT_EXTERNAL_AGENT, runtimeBinEnv, spawnWithTimeout, type AgentName} from "./driver";
import {
    ensureLocalIdentity, newId, utcNow, withParaxDbReadOnly,
    type AgentRow, type AgentModelRow, type AgentModelEffortRow,
} from "../db";

// 只用于展示排序，候选档位取自工具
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
 * 执行版本、帮助或清单命令，区分未安装和运行失败
 * @param agent 工具名
 * @param command 查询参数
 * @param env 调用环境
 */
function queryCli(agent: AgentName, command: "--version" | "models" | "--help", env: NodeJS.ProcessEnv) {
    const childEnv = runtimeBinEnv(env);
    if (!Bun.which(agent, {PATH: childEnv.PATH})) {
        return null;
    }
    if (agent === "claude") {
        stripClaudeParentEnv(childEnv);
    }
    const timeoutMs = command === "models" ? 15_000 : 5_000;
    const child = spawnWithTimeout([agent, command], {repoRoot: process.cwd(), prompt: "", timeoutMs}, childEnv);
    let error: string | null = null;
    if (child.timedOut) {
        error = `${agent} ${command} timed out after ${timeoutMs}ms`;
    } else if (child.unavailable || child.exitCode !== 0) {
        error = child.stderr.trim() || `${agent} ${command} exited with code ${child.exitCode}`;
    }
    return {stdout: child.stdout, stderr: child.stderr, error};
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
    fixed: boolean;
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

/**
 * 读取 Codex 的可选模型和各自支持的档位
 * @param env 缓存目录与用户目录
 */
function codexModels(env: NodeJS.ProcessEnv): Model[] {
    const home = env.HOME || env.USERPROFILE || homedir();
    const file = join(codexHomeDir(home, env), "models_cache.json");
    const {models}: {models: CachedModel[]} = JSON.parse(readFileSync(file, "utf8"));
    const listed = models.filter(model => {
        if (typeof model.visibility !== "string") {
            throw new Error(`Invalid visibility for ${model.slug}`);
        }
        return model.visibility === "list";
    });
    for (const model of listed) {
        if (model.priority !== undefined && !Number.isFinite(model.priority)) {
            throw new Error(`Invalid priority for ${model.slug}`);
        }
    }
    return listed.sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity)).map(model => ({
        code: model.slug.trim(), display_name: model.display_name?.trim() || model.slug.trim(),
        efforts: model.supported_reasoning_levels.map(level => level.effort.trim()),
        fixed: model.supported_reasoning_levels.length === 0,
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
    let levels: string[] | undefined;
    for (const line of result.stdout.split("\n")) {
        const [raw, display] = line.split("\t");
        const code = raw!.trim();
        if (code) {
            const fixed = /(?:^|-)orchestrator(?:$|-)/i.test(code) || /-(none|minimal|low|medium|high|xhigh|max)$/i.test(code);
            models.push({
                code, display_name: display?.trim() || code,
                fixed, efforts: fixed ? [] : (levels ??= helpEfforts("agy", env)),
            });
        }
    }
    return models;
}

/**
 * 按同组规范名排除空值和重复项
 * @param names 模型代码或档位名
 * @param group 分组名称
 */
function checkedKeys(names: string[], group: string) {
    const keys = names.map(key);
    if (keys.includes("")) {
        throw new Error(`Empty ${group}`);
    }
    if (new Set(keys).size !== keys.length) {
        throw new Error(`Duplicate ${group}`);
    }
    return keys;
}

/**
 * 只取帮助中档位选项的括号列表，格式未知时交给工具决定
 * @param agent 提供帮助的工具
 * @param env 工具运行环境
 */
function helpEfforts(agent: "agy" | "claude", env: NodeJS.ProcessEnv): string[] {
    const result = queryCli(agent, "--help", env);
    if (!result || result.error) {
        return [];
    }
    const help = `${result.stdout}\n${result.stderr}`;
    const list = help.match(/--effort\b(?:[^\n]|\n(?![ \t]*-))*?\((?:choices:\s*)?([^()]+)\)/i)?.[1];
    const levels = list?.split(/[,|]/).map(item => item.trim().replace(/^['"]|['"]$/g, "")) ?? [];
    return levels.length > 1 && levels.every(value => /^[\w-]+$/.test(value)) && new Set(levels.map(key)).size === levels.length ? levels : [];
}

/**
 * 按主会话类型选择同一来源的地址和凭据
 * @param env 启动环境
 */
function claudeEndpoint(env: NodeJS.ProcessEnv) {
    let settings: {env?: NodeJS.ProcessEnv} = {};
    try {
        settings = JSON.parse(readFileSync(join(hostConfigRoot("claude", env), "settings.json"), "utf8"));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            throw new Error("Invalid user settings");
        }
    }
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
        throw new Error("Invalid user settings");
    }
    const {env: user = {}} = settings;
    if (!user || typeof user !== "object" || Array.isArray(user)) {
        throw new Error("Invalid user settings");
    }
    const [first, second] = env.CLAUDE_CODE_ENTRYPOINT === "claude-desktop" ? [env, user] : [user, env];
    for (const name of ["BEDROCK", "VERTEX", "FOUNDRY", "ANTHROPIC_AWS", "ANTHROPIC_GOOGLE_CLOUD"]) {
        const flag = `CLAUDE_CODE_USE_${name}`;
        if (/^(1|true|yes|on)$/i.test(String(first[flag] ?? second[flag] ?? "").trim())) {
            throw new Error("Cloud routing does not support model discovery");
        }
    }
    const fields = ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"];
    if (fields.some(name => user[name] !== undefined && typeof user[name] !== "string")) {
        throw new Error("Invalid user settings");
    }
    const group = fields.some(name => first[name] !== undefined) ? first : second;
    const base = group.ANTHROPIC_BASE_URL?.trim();
    const token = group.ANTHROPIC_AUTH_TOKEN?.trim();
    const apiKey = group.ANTHROPIC_API_KEY?.trim();
    if ((!base && group === first && first.ANTHROPIC_BASE_URL === undefined && second.ANTHROPIC_BASE_URL?.trim())
        || (base && !token && !apiKey)) {
        throw new Error("Configure the base URL and credentials together");
    }
    if (!token && !apiKey) {
        throw new Error("No API credentials");
    }
    const url = URL.parse(base || "https://api.anthropic.com");
    if (!url) {
        throw new Error("Invalid base URL");
    }
    const prefix = url.pathname.replace(/\/+$/, "");
    url.pathname = prefix + (prefix.endsWith("/v1") ? "/models" : "/v1/models");
    const headers: Record<string, string> = {"anthropic-version": "2023-06-01"};
    if (token) {
        headers.Authorization = `Bearer ${token}`;
    } else {
        headers["x-api-key"] = apiKey!;
    }
    return {url, headers};
}

/**
 * 在同一时限内读完所有分页，失败时只报告类别或状态码
 * @param env 主会话环境
 */
async function claudeModels(env: NodeJS.ProcessEnv): Promise<Model[]> {
    const {url, headers} = claudeEndpoint(env);
    const signal = AbortSignal.timeout(15_000);
    const cursors = new Set<string>();
    const models: Model[] = [];
    let levels: string[] | undefined;
    while (true) {
        let response;
        try {
            response = await fetch(url.href, {method: "GET", headers, signal, redirect: "error"});
        } catch {
            throw new Error(signal.aborted ? "Model request timed out" : "Model request failed");
        }
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        const page = await response.json().catch(() => null);
        if (signal.aborted) {
            throw new Error("Model request timed out");
        }
        if (!Array.isArray(page?.data)) {
            throw new Error("Invalid model list");
        }
        for (const item of page.data) {
            if (typeof item?.id !== "string" || !item.id.trim()) {
                throw new Error("Invalid model list");
            }
            const code = item.id.trim();
            const info = item.capabilities?.effort;
            const fixed = info?.supported === false;
            let efforts: string[] = [];
            if (!info) {
                levels ??= helpEfforts("claude", env);
                efforts = levels;
            } else if (!fixed) {
                efforts = Object.keys(info).filter(name => info[name]?.supported === true);
            }
            const display_name = (typeof item.display_name === "string" && item.display_name.trim()) || code;
            models.push({code, display_name, fixed, efforts});
        }
        if (!page.has_more) {
            return models;
        }
        if (typeof page.last_id !== "string" || !page.last_id.trim() || cursors.has(page.last_id)) {
            throw new Error("Invalid model list");
        }
        cursors.add(page.last_id);
        url.searchParams.set(page.object === "list" ? "after" : "after_id", page.last_id);
    }
}

// 推荐项只用于展示，宿主的覆盖值独立保存
export interface AgentCatalog {
    agent: AgentName;
    initialized: boolean;
    models: Array<{
        id?: string;
        code: string;
        display_name: string;
        is_default: number;
        source: AgentModelRow["source"];
        effort_fixed: number;
        efforts: Array<{id?: string; effort: string; is_default: number}>;
    }>;
}

export interface ModelChange {
    action: "add" | "remove";
    agent: AgentName;
    code: string;
}

/**
 * 在事务外准备指定范围，普通保存只补尚未尝试过的工具
 * @param scope 主动刷新范围，普通保存时留空
 * @param stored 已存目录和各家的初始化标记
 * @param env 清单来源的调用环境
 */
export async function prepareAgentCatalog(scope: AgentName | "all" | undefined, stored: AgentCatalog[], env = process.env): Promise<AgentCatalog[]> {
    const catalogs: AgentCatalog[] = [];
    for (const agent of AGENT_NAMES) {
        if (scope ? scope !== "all" && scope !== agent : stored.some(list => list.agent === agent && list.initialized)) {
            continue;
        }
        const catalog: AgentCatalog = {agent, initialized: true, models: []};
        try {
            let models: Model[];
            if (agent === "codex") {
                models = codexModels(env);
            } else if (agent === "agy") {
                models = agyModels(env);
            } else {
                models = await claudeModels(env);
            }
            checkedKeys(models.map(model => model.code), "model code");
            catalog.models = models.map((model, i) => {
                const keys = checkedKeys(model.efforts, "effort");
                const preferred = keys.indexOf(model.defaultEffort ?? "");
                const index = preferred >= 0 ? preferred : Math.max(0, keys.indexOf("medium"));
                return {code: model.code, display_name: model.display_name, is_default: Number(i === 0),
                    source: "auto", effort_fixed: Number(model.fixed),
                    efforts: model.efforts.map((effort, j) => ({effort, is_default: Number(j === index)}))};
            });
        } catch (error) {
            if (scope || (agent === "codex" && (error as NodeJS.ErrnoException).code !== "ENOENT")) {
                throw new Error(`${agent}: ${(error as Error).message}`);
            }
        }
        if (scope && !catalog.models.length) {
            throw new Error(`${agent}: Empty model list`);
        }
        catalogs.push(catalog);
    }
    return catalogs;
}

/**
 * 读取当前目录，保留已尝试但没有候选的工具
 * @param db 字典所在连接
 */
export function readAgentCatalog(db: Database): AgentCatalog[] {
    const agents = db.query<AgentRow, []>("SELECT id, code, catalog_initialized FROM parax_agents").all();
    const models = db.query<AgentModelRow, []>("SELECT * FROM parax_agent_models ORDER BY is_default DESC, code").all();
    const efforts = Map.groupBy(db.query<AgentModelEffortRow, []>("SELECT * FROM parax_agent_model_efforts").all(), row => row.agent_model_id);
    return agents.map(agent => ({
        agent: agent.code, initialized: !!agent.catalog_initialized,
        models: models.filter(row => row.agent_id === agent.id).map(({id, code, display_name, is_default, source, effort_fixed}) => ({
            id, code, display_name, is_default, source, effort_fixed,
            efforts: (efforts.get(id) ?? []).map(level => ({id: level.id, effort: level.effort, is_default: level.is_default}))
                .sort((a, b) => compareEfforts(a.effort, b.effort)),
        })),
    }));
}

/**
 * 让手填项优先占用同名代码，再从剩余自动项中选推荐
 * @param list 新拉取的自动候选
 * @param manual 已有的手填候选
 */
function automaticModels(list: AgentCatalog, manual: {code: string}[]) {
    const names = new Set(manual.map(row => key(row.code)));
    return list.models.filter(row => !names.has(key(row.code))).map((row, i) => ({...row, is_default: Number(i === 0)}));
}

/**
 * 在预览或提交时核对同名项及其来源
 * @param change 手填模型操作
 * @param found 同一工具下的同名项
 */
function checkModelChange(change: ModelChange, found?: {source: AgentModelRow["source"]} | null) {
    const {agent, action, code} = change;
    if (action === "add") {
        if (found) {
            throw new Error(`Model already exists for ${agent}: ${code}`);
        }
    } else if (!found) {
        throw new Error(`Unknown model for ${agent}: ${code}`);
    } else if (found.source !== "manual") {
        throw new Error("Only manual models can be removed");
    }
}

/**
 * 按刷新、手填的顺序合成可供选择的目录
 * @param stored 已存清单
 * @param prepared 本批拉取的清单
 * @param change 手填模型操作
 */
export function catalogChoices(stored: AgentCatalog[], prepared: AgentCatalog[], change?: ModelChange): AgentCatalog[] {
    return AGENT_NAMES.map(agent => {
        const current = stored.find(list => list.agent === agent);
        const fresh = prepared.find(list => list.agent === agent);
        let models = current?.models.slice() ?? [];
        if (fresh) {
            const manual = models.filter(row => row.source === "manual");
            models = [...automaticModels(fresh, manual), ...manual];
        }
        if (change?.agent === agent) {
            const code = change.code.trim();
            const found = models.find(row => key(row.code) === key(code));
            checkModelChange(change, found);
            if (change.action === "add") {
                models.push({code, display_name: code, source: "manual", is_default: 0, effort_fixed: 0, efforts: []});
            } else {
                models = models.filter(row => row !== found);
            }
        }
        return {agent, initialized: !!(fresh || current?.initialized), models};
    });
}

/**
 * 统计逻辑增删改，同名候选沿用原主键
 * @param rows 本批候选及匹配的旧行
 * @param count 旧行数
 */
function counts(rows: {old: unknown; updated: boolean | undefined}[], count: number) {
    const added = rows.filter(row => !row.old).length;
    return {added, updated: rows.filter(row => row.updated).length, deleted: count - rows.length + added};
}

/**
 * 对照当前宿主和目录计算单家差异，预览与提交共用
 * @param db 只读快照或写事务连接，缺库时为空
 * @param hosts 当前宿主记录
 * @param list 单家自动候选
 */
function matchCatalog(db: Database | null, hosts: AgentRow[], list: AgentCatalog) {
    const owner = hosts.find(row => row.code === list.agent);
    const previous = owner && db ? db.query<AgentModelRow, [string]>("SELECT * FROM parax_agent_models WHERE agent_id = ?").all(owner.id) : [];
    const levels = owner && db ? db.query<AgentModelEffortRow, [string]>(`SELECT e.* FROM parax_agent_model_efforts e
        JOIN parax_agent_models m ON e.agent_model_id = m.id WHERE m.agent_id = ? AND m.source = 'auto'`).all(owner.id) : [];
    const oldModels = new Map(previous.filter(row => row.source === "auto").map(row => [key(row.code), row]));
    const oldLevels = Map.groupBy(levels, row => row.agent_model_id);
    const models = automaticModels(list, previous.filter(row => row.source === "manual")).map(model => {
        const old = oldModels.get(key(model.code));
        const id = old?.id ?? newId();
        const efforts = model.efforts.map(level => {
            const prior = oldLevels.get(id)?.find(row => key(row.effort) === key(level.effort));
            const updated = prior && (prior.effort !== level.effort || prior.is_default !== level.is_default);
            return {...level, old: prior, id: prior?.id ?? newId(), updated};
        });
        const updated = old && (old.code !== model.code || old.display_name !== model.display_name
            || old.is_default !== model.is_default || old.effort_fixed !== model.effort_fixed);
        return {...model, old, id, efforts, updated};
    });
    const migrations = [];
    for (const host of hosts) {
        if (host.review_target_agent_id !== owner?.id || !host.review_model_id) {
            continue;
        }
        const old = previous.find(row => row.id === host.review_model_id);
        if (old?.source !== "auto") {
            continue;
        }
        const retained = models.find(row => row.id === old.id);
        const effort = host.review_effort;
        if (retained) {
            const unavailable = retained.effort_fixed || (retained.efforts.length && effort
                && !retained.efforts.some(row => key(row.effort) === key(effort)));
            if (!effort || !unavailable) {
                continue;
            }
        }
        migrations.push({host: host.code, from: {model: old.code, effort}, to: {model: retained?.code ?? null, effort: null}});
    }
    const result = {agent: list.agent, models: counts(models, oldModels.size),
        efforts: counts(models.flatMap(model => model.efforts), levels.length), migrations};
    return {models, result};
}

/**
 * 在只读快照中按本次请求范围预览目录变化
 * @param root 状态根目录
 * @param catalogs 本批已拉取的候选
 */
export function previewAgentCatalog(root: string, catalogs: AgentCatalog[]) {
    /**
     * 缺库时按空目录计算新增项
     * @param db 目录所在连接
     */
    const preview = (db: Database | null) => {
        const hosts = db?.query<AgentRow, []>("SELECT * FROM parax_agents").all() ?? [];
        return catalogs.map(list => matchCatalog(db, hosts, list).result);
    };
    return withParaxDbReadOnly(root, db => db.transaction(() => preview(db)).deferred(), "snapshot") ?? preview(null);
}

/**
 * 在同一事务中清理失效引用并替换本家自动候选
 * @param db 写连接
 * @param owner 目录所属工具
 * @param group 锁内重算的差异与新行
 * @param userId 操作人
 * @param now 本批时间
 */
function replaceModels(db: Database, owner: AgentRow, group: ReturnType<typeof matchCatalog>, userId: string, now: string) {
    const {models, result} = group;
    for (const {host, to} of result.migrations) {
        db.run(`UPDATE parax_agents SET review_model_id = CASE WHEN ? IS NULL THEN NULL ELSE review_model_id END,
            review_effort = NULL, updated_by = ?, updated_at = ? WHERE code = ?`, [to.model, userId, now, host]);
    }
    if (!Object.values(result.models).some(Boolean) && !Object.values(result.efforts).some(Boolean)) {
        return;
    }
    db.run(`DELETE FROM parax_agent_model_efforts WHERE agent_model_id IN
        (SELECT id FROM parax_agent_models WHERE agent_id = ? AND source = 'auto')`, [owner.id]);
    db.run("DELETE FROM parax_agent_models WHERE agent_id = ? AND source = 'auto'", [owner.id]);
    for (const {id, old, code, display_name, is_default, effort_fixed} of models) {
        db.run("INSERT INTO parax_agent_models VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'auto', ?)",
            [id, old?.created_by ?? userId, old?.created_at ?? now, userId, now, owner.id, code, display_name, is_default, effort_fixed]);
    }
    for (const model of models) {
        for (const {id, old, effort, is_default} of model.efforts) {
            db.run("INSERT INTO parax_agent_model_efforts VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                [id, old?.created_by ?? userId, old?.created_at ?? now, userId, now, model.id, effort, is_default]);
        }
    }
}

/**
 * 持有配置写锁时建立跨家目标，按范围刷新后再处理手填项
 * @param db 当前写事务连接
 * @param prepared 事务外准备的自动清单
 * @param scope 主动刷新范围，留空时跳过已初始化的工具
 * @param change 手填模型操作
 */
export function applyCatalogs(db: Database, prepared: AgentCatalog[], scope?: AgentName | "all", change?: ModelChange) {
    const {userId} = ensureLocalIdentity(db);
    const now = utcNow();
    const query = db.query<AgentRow, []>("SELECT * FROM parax_agents");
    let agents = query.all();
    if (!agents.length) {
        const {getHostConfig}: typeof hosts = require("../../hosts");
        const ids = new Map(AGENT_NAMES.map(agent => [agent, newId()]));
        for (const [agent, id] of ids) {
            db.run("INSERT INTO parax_agents VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, ?6, NULL, NULL, 0)",
                [id, userId, now, agent, getHostConfig(agent).displayName, ids.get(DEFAULT_EXTERNAL_AGENT[agent])!]);
        }
        agents = query.all();
    }
    const results = [];
    for (const list of prepared) {
        const owner = agents.find(row => row.code === list.agent)!;
        if (scope ? scope !== "all" && scope !== list.agent : owner.catalog_initialized) {
            continue;
        }
        const group = matchCatalog(db, agents, list);
        replaceModels(db, owner, group, userId, now);
        if (!owner.catalog_initialized) {
            db.run("UPDATE parax_agents SET catalog_initialized = 1, updated_by = ?, updated_at = ? WHERE id = ?", [userId, now, owner.id]);
        }
        results.push(group.result);
    }
    if (change) {
        const {agent, action} = change;
        const code = change.code.trim();
        const owner = agents.find(row => row.code === agent)!;
        const model = db.query<Pick<AgentModelRow, "id" | "source">, [string, string]>(
            "SELECT id, source FROM parax_agent_models WHERE agent_id = ? AND lower(trim(code)) = lower(?)").get(owner.id, code);
        checkModelChange(change, model);
        if (action === "add") {
            db.run("INSERT INTO parax_agent_models VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, ?5, 0, 'manual', 0)",
                [newId(), userId, now, owner.id, code]);
        } else {
            db.run(`UPDATE parax_agents SET review_model_id = NULL, review_effort = NULL,
                updated_by = ?, updated_at = ? WHERE review_model_id = ?`, [userId, now, model!.id]);
            db.run("DELETE FROM parax_agent_models WHERE id = ? AND source = 'manual'", [model!.id]);
        }
    }
    return results;
}
