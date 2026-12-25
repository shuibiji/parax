/**
 * @fileoverview 管理配置清单、只读快照和批量写入
 */
import type {Database} from "bun:sqlite";
import {existsSync} from "node:fs";

import {readExternalRoutes, reviewEffort, setExternalRoute} from "../agents/routes";
import {
    applyCatalogs, catalogChoices, probeAgentVersion, readAgentCatalog, type AgentCatalog,
} from "../agents/catalog";
import {AGENT_NAMES, DEFAULT_EXTERNAL_AGENT, type AgentName} from "../agents/driver";
import {
    ensureLocalIdentity, newId, paraxDbPath, utcNow, withParaxDb, withParaxDbReadOnly, withTransaction, type UserConfigRow,
} from "../db";
import type {ConfigMenuChange, ConfigMenuSpec, ConfigMenuBatch, ExternalRouteChoice} from "./menu";
import {DEFAULT_PROTECTED_BRANCHES} from "../safety/branch-guard";
import {
    CONFIG_KEYS, CONFIG_SETTINGS, MONITOR_SETTING,
    deriveSlug, explicitValue, isKnownKey, publicKey, resolveGet, validatedSettings, validateSet,
    mergeProjectSettings, paraxStateRoot, readProjectSnapshot, readUserConfig, setMaxConcurrency, validateProjectChange,
} from "./settings";
import {DEFAULT_MAX_CONCURRENCY} from "../orchestrator/runtime-types";

// 清单顺序决定聊天编号，只有带列名的七项接受 get、set 和 reset
const CONFIG_ITEMS = [
    ...CONFIG_SETTINGS,
    {key: "global.careful_patterns", scope: "global", action: "careful-patterns", label: "Global rules", values: ["replace", "clear"]},
    {key: "max_concurrency", scope: "global", action: "concurrency", label: "Concurrency", values: ["1", "2", "4", "8"]},
    ...AGENT_NAMES.map(host => ({key: `review ${host}`, scope: "routes", action: "review", host, label: `Review for ${host}`,
        values: [...AGENT_NAMES.filter(name => name !== host), "--reset"]} as const)),
    {key: "base_branch", scope: "project", action: "branch configure", label: "Base branch", values: ["local", "custom", "auto"]},
    {key: "branch_naming_mode", scope: "project", action: "branch configure", label: "Naming mode", values: ["ask", "smart", "inherit"]},
    {key: "branch_naming_pattern", scope: "project", action: "branch configure", label: "Naming pattern", values: ["replace", "clear"]},
    {key: "protected_branches", scope: "project", action: "branch configure", label: "Additional protection", values: ["names/globs", "clear"]},
    {key: "no_test_bootstrap", scope: "project", action: "audit", label: "Test bootstrap declined", values: ["true", "false"]},
    {key: "project.careful_patterns", scope: "project", action: "careful-patterns", label: "Project rules", values: ["replace", "clear"]},
    MONITOR_SETTING,
] as const;

/**
 * 在一次写入中应用多项配置变更
 *
 * @param changes 配置变更
 * @param env 路径环境变量
 * @param batch 同批确认的复核、并发和清单变更
 */
export function applyConfigChanges(
    changes: readonly ConfigMenuChange[],
    env: Readonly<NodeJS.ProcessEnv> = process.env,
    batch?: ConfigMenuBatch,
) {
    for (const change of changes) {
        if (!isKnownKey(change.key)) {
            throw new Error(`config: unknown key "${change.key}"`);
        }
        if (change.action === "set") {
            const error = validateSet(change.key, change.value);
            if (error) {
                throw new Error(`config: ${error}`);
            }
        }
    }
    return saveChanges(changes, env, batch);
}

/**
 * 解析全部配置键的当前值和来源
 *
 * @param stored 已存配置
 * @returns 配置键、当前值和来源列表
 */
export function resolveList(
    stored: Record<string, string>,
): Array<{key: string; value: string; source: "set" | "default"}> {
    return Object.keys(CONFIG_KEYS).map((key) => {
        const isSet = Object.prototype.hasOwnProperty.call(stored, key);
        return {
            key,
            value: isSet ? stored[key]! : CONFIG_KEYS[key]!.default,
            source: isSet ? "set" : "default",
        };
    });
}

/**
 * 按清单编号解析枚举键的值和显式来源
 * @param stored 已存配置
 */
export function resolveConfigMenuSpecs(stored: Record<string, string>): ConfigMenuSpec[] {
    return CONFIG_ITEMS.flatMap<ConfigMenuSpec>((item, index) => "column" in item ? [{
        number: index + 1, key: item.key, scope: "global", action: "set", label: item.label,
        current: resolveGet(stored, item.key)!, defaultValue: item.default,
        source: explicitValue(stored, item.key) !== undefined ? "set" : "default", values: item.values,
    }] : []);
}

/**
 * 按 Careful 的匹配规则统计有效行
 * @param text 附加规则原文
 */
function ruleCount(text: string) {
    return String(text.split(/\r?\n/).filter(line => line.trim() && !line.startsWith("#")).length);
}

/**
 * 为项目配置和附加规则确定同一项目代号
 * @param cwd 调用目录
 * @param env 本次项目和状态目录环境
 */
export function configProjectSlug(cwd: string, env: NodeJS.ProcessEnv) {
    const slug = deriveSlug(cwd, false, env);
    if (slug === "unknown") {
        throw new Error("config: cannot identify the current project");
    }
    return slug;
}

/**
 * 读取工作树中的项目设置，仓外和裸仓保留全局选项
 * @param cwd 调用目录
 * @param env 当前项目与状态目录环境
 */
function currentProject(cwd: string, env: NodeJS.ProcessEnv) {
    const tree = Bun.spawnSync(["git", "rev-parse", "--is-inside-work-tree"], {cwd, env: {...env, LC_ALL: "C"}});
    if (tree.exitCode !== 0) {
        const error = tree.stderr.toString();
        if (tree.exitCode === 128 && /^fatal: not a git repository \(/m.test(error)) {
            return;
        }
        throw new Error(error.trimEnd());
    }
    if (tree.stdout.toString().trim() === "true") {
        const slug = configProjectSlug(cwd, env);
        return {slug, cwd, ...readProjectSnapshot(slug, env)};
    }
}

/**
 * 给聊天和终端生成同一份配置快照，不探测工具或拉取清单
 * @param cwd 本次工作目录
 * @param env 当前配置环境
 */
export function configSnapshot(cwd: string, env: NodeJS.ProcessEnv) {
    const user = readUserConfig(env);
    const specs = resolveConfigMenuSpecs(validatedSettings(user).stored);
    const globalPatterns = user?.careful_patterns ?? "";
    const reviews = externalRouteChoices(paraxStateRoot(env));
    let project;
    let projectError;
    try {
        project = currentProject(cwd, env);
    } catch (error) {
        projectError = (error as Error).message;
    }
    for (const [index, item] of CONFIG_ITEMS.entries()) {
        if ("column" in item) {
            continue;
        }
        const spec = {...item, number: index + 1};
        if (item.action === "review") {
            const route = reviews.find(row => row.host === item.host)!;
            const source = route.target === DEFAULT_EXTERNAL_AGENT[item.host] ? "default target" : "custom target";
            specs.push({...spec, current: externalRouteSummary(route), source});
        } else if (item.action === "concurrency") {
            const limit = user?.max_concurrency ?? DEFAULT_MAX_CONCURRENCY;
            specs.push({...spec, current: String(limit), source: limit === DEFAULT_MAX_CONCURRENCY ? "default" : "custom"});
        } else if (item.scope === "global") {
            specs.push({...spec, current: ruleCount(globalPatterns), source: "built-in + global"});
        } else if (!project) {
            specs.push({...spec, current: "unavailable", source: projectError ?? "requires a Git working tree"});
        } else {
            const {settings, naming, noTestBootstrap, carefulPatterns, slug} = project;
            switch (item.key) {
                case "base_branch":
                    specs.push({...spec, current: settings.base_branch ?? "auto", source: settings.base_branch ? "override" : "auto"});
                    break;
                case "branch_naming_mode":
                    specs.push({...spec, current: naming.mode, source: settings.branch_naming ? "override" : "follow global"});
                    break;
                case "branch_naming_pattern":
                    specs.push({...spec, current: naming.pattern ?? "none", source: naming.pattern ? "override" : "unset"});
                    break;
                case "protected_branches":
                    specs.push({...spec, current: JSON.stringify(settings.protected_branches ?? []), source: `built-in (${DEFAULT_PROTECTED_BRANCHES.join(", ")}) + extra`});
                    break;
                case "no_test_bootstrap":
                    specs.push({...spec, slug, current: String(noTestBootstrap), source: noTestBootstrap ? "declined" : "default"});
                    break;
                case "project.careful_patterns":
                    specs.push({...spec, current: ruleCount(carefulPatterns), source: "built-in + global + project"});
                    break;
            }
        }
    }
    specs.sort((a, b) => a.number - b.number);
    return {specs, reviews, globalPatterns, project, projectError};
}

/**
 * 返回当前会话可展示的固定编号清单
 * @param cwd 调用目录
 * @param env 当前配置环境
 */
export function currentConfigMenuSpecs(cwd = process.cwd(), env = process.env) {
    return configSnapshot(cwd, env).specs;
}

/**
 * 列出全部配置键的默认值
 *
 * @returns 配置键和默认值列表
 */
export function resolveDefaults(): Array<{key: string; value: string}> {
    return Object.entries(CONFIG_KEYS).map(([key, spec]) => ({
        key,
        value: spec.default,
    }));
}

/**
 * 只读各工具的目录和初始化状态
 * @param root 状态根目录
 */
export function storedCatalog(root: string) {
    return withParaxDbReadOnly(root, readAgentCatalog, "snapshot") ?? [];
}

/**
 * 仅查找用户指定的模型，跟随时不借用推荐项
 * @param catalogs 本次可选目录
 * @param choice 复核选择
 */
function selectedModel(catalogs: AgentCatalog[], choice: ExternalRouteChoice) {
    const code = choice.model?.trim();
    if (code === undefined) {
        return;
    }
    const normalized = code.toLowerCase();
    const model = catalogs.find(list => list.agent === choice.target)?.models.find(row => row.code.toLowerCase() === normalized);
    if (!model) {
        throw new Error(`Unknown model for ${choice.target}: ${code}. Run parax config model add ${choice.target} ${code} first`);
    }
    return model;
}

// 直接命令与交互菜单共用同一组列更新
type SettingChange = {key: string; action: "reset"} | {key: string; action: "set"; value: string};

/**
 * 确认后整批写入已备好的候选、路由和偏好
 * @param changes 已校验的枚举配置变更
 * @param env 路径环境变量
 * @param batch 同批确认的其他配置
 */
export function saveChanges(changes: readonly SettingChange[], env = process.env, batch?: ConfigMenuBatch) {
    const checkedBase = batch?.project ? validateProjectChange(batch.project, env, true) : undefined;
    const saveConcurrency = batch?.concurrency === undefined ? undefined : setMaxConcurrency(null, batch.concurrency);
    const root = paraxStateRoot(env);
    const reviews = batch?.reviews ?? [];
    const prepared = batch?.catalogs ?? [];
    const editCatalog = reviews.length || batch?.refresh || batch?.model;
    if (editCatalog && !existsSync(paraxDbPath(root))) {
        const choices = catalogChoices([], prepared, batch?.model);
        for (const choice of reviews) {
            reviewEffort(choice.effort ?? null, selectedModel(choices, choice));
        }
    }
    return withParaxDb(root, db => withTransaction(db, () => {
        const result = editCatalog ? applyCatalogs(db, prepared, batch?.refresh, batch?.model) : undefined;
        if (reviews.length) {
            const catalogs = readAgentCatalog(db);
            for (const choice of reviews) {
                const model = selectedModel(catalogs, choice);
                setExternalRoute(db, choice.host, choice.target, {review_model_id: model?.id ?? null, review_effort: choice.effort ?? null});
            }
        }
        if (changes.length || batch?.globalPatterns !== undefined) {
            writeSettings(db, changes, batch?.globalPatterns);
        }
        if (batch?.project) {
            mergeProjectSettings(db, batch.project, env, checkedBase);
        }
        saveConcurrency?.(db);
        return batch?.refresh ? result : undefined;
    }));
}

/**
 * 合并选中列及显式键
 * @param db 批量写入连接
 * @param changes 本次设置或重置的列
 * @param globalPatterns 本次替换的全局附加规则
 */
function writeSettings(db: Database, changes: readonly SettingChange[], globalPatterns?: string) {
    const {userId} = ensureLocalIdentity(db);
    const now = utcNow();
    const row = db.query<UserConfigRow, [string]>("SELECT * FROM parax_user_configs WHERE user_id = ?").get(userId);
    const {explicit} = validatedSettings(row);
    const patch = new Map<keyof UserConfigRow, string | number>();
    if (globalPatterns !== undefined) {
        patch.set("careful_patterns", globalPatterns);
    }
    for (const change of changes) {
        const spec = CONFIG_KEYS[publicKey(change.key)]!;
        if (change.action === "reset") {
            explicit.delete(spec.column);
        } else {
            explicit.add(spec.column);
        }
        const value = change.action === "reset" ? spec.default : change.value;
        patch.set(spec.column, spec.values.includes("true") ? Number(value === "true") : value);
    }
    if (!row && !explicit.size && !patch.has("careful_patterns")) {
        return;
    }
    patch.set("explicit_keys_json", JSON.stringify([...explicit]));
    const columns = [...patch.keys()];
    if (columns.every((column) => row?.[column] === patch.get(column))) {
        return;
    }
    if (row) {
        const assignments = columns.map((column) => `${column} = ?`).join(", ");
        db.run(`UPDATE parax_user_configs SET ${assignments}, updated_by = ?, updated_at = ? WHERE id = ?`,
            [...patch.values(), userId, now, row.id]);
    } else {
        db.run(`INSERT INTO parax_user_configs (id, created_by, created_at, updated_by, updated_at, user_id, ${columns.join(", ")})
            VALUES (?1, ?2, ?3, ?2, ?3, ?2, ${columns.map(() => "?").join(", ")})`,
        [newId(), userId, now, ...patch.values()]);
    }
}

/**
 * 只探测选中的工具，列出候选来源和档位能力
 * @param root 状态根目录
 * @param agent 可选的工具和宿主过滤条件
 * @param env 工具运行环境
 */
export function localTools(root: string, agent?: AgentName, env = process.env) {
    const catalogs = storedCatalog(root);
    const tools = AGENT_NAMES.filter(name => !agent || agent === name).map(name => ({
        ...probeAgentVersion(name, env),
        models: (catalogs.find(list => list.agent === name)?.models ?? []).map(({code, display_name, is_default, source, effort_fixed, efforts}) => ({
            code, name: display_name, recommended: !!is_default, source, effort_fixed,
            efforts: efforts.map(level => ({effort: level.effort, recommended: !!level.is_default})),
        })),
    }));
    return {catalogs, tools};
}

/**
 * 只将手选的模型和档位作为覆盖值展示
 * @param root 状态根目录
 * @param agent 仅查看指定宿主
 */
export function externalRouteChoices(root: string, agent?: AgentName) {
    return readExternalRoutes(root).filter(row => !agent || row.host === agent).map(row => ({
        host: row.host, target: row.target,
        model: row.model ?? undefined,
        effort: row.effort ?? undefined,
    }));
}

/**
 * 显示复核选择，不推测工具运行时取值
 * @param row 宿主复核设置
 */
export function externalRouteSummary(row: ExternalRouteChoice) {
    const model = row.model ? `manual ${row.model}` : "follow";
    const effort = row.effort ? `manual ${row.effort}` : "follow";
    return `${row.host} → ${row.target}: model ${model}, effort ${effort}`;
}
