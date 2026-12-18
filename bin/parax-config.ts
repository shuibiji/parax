/**
 * @fileoverview 读写并校验全局用户配置
 */
import type {Database} from "bun:sqlite";
import {existsSync, readFileSync} from "node:fs";

import {readMaxConcurrency, readReviewRoutes, setMaxConcurrency, setReviewRoute} from "../lib/agent-config";
import {
    ensureAgentCatalog, prepareAgentCatalog, previewAgentCatalog, probeAgentVersion, readAgentCatalog, refreshAgentCatalog,
    type AgentCatalog,
} from "../lib/agent-models-refresh";
import {AGENT_NAMES, DEFAULT_EXTERNAL_AGENT, type AgentName} from "../lib/agents";
import {
    ensureLocalIdentity, newId, paraxDbPath, utcNow, withParaxDb, withParaxDbReadOnly, withTransaction, type UserConfigRow,
} from "../lib/db";
import type {
    InteractiveConfigChange,
    InteractiveConfigSpec,
    ConfigBatch,
    PromptApi,
    ReviewChoice,
} from "../lib/interactive-prompts.ts";
import {paraxStateRoot, readProjectCarefulPatterns, readUserConfig, writeProjectCarefulPatterns} from "../lib/project-settings.ts";
import {deriveSlug} from "./parax-slug.ts";

/**
 * 仅在终端编辑时加载提示库
 */
const loadEditor = () => import("../lib/interactive-prompts.ts");

// 单个配置键的默认值、取值范围和菜单标签
interface KeySpec {
    column: keyof UserConfigRow;
    default: string;
    values: readonly string[];
    label?: string;
}

// 配置键及其默认值、闭集和菜单标签
const CONFIG_KEYS: Record<string, KeySpec> = {
    routing_declined: {
        column: "routing_declined",
        default: "false",
        values: ["true", "false"],
    },
    branch_naming_default: {
        column: "branch_naming_default",
        default: "ask",
        values: ["ask", "smart"],
        label: "Branch creation",
    },
    update_check: {
        column: "update_check",
        default: "true",
        values: ["true", "false"],
        label: "Automatic update checks",
    },
    claude_api_recovery: {
        column: "api_recovery_enabled",
        default: "true",
        values: ["true", "false"],
        label: "API failure recovery",
    },
    codex_reviews: {
        column: "external_reviews",
        default: "enabled",
        values: ["enabled", "disabled"],
        label: "External reviews",
    },
    skip_eng_review: {
        column: "skip_eng_review",
        default: "false",
        values: ["true", "false"],
        label: "Skip manual engineering review recommendations and waive the Dashboard engineering review requirement",
    },
};

/**
 * 将列名别名还原成菜单使用的公开键
 * @param key 用户输入的键名
 */
function publicKey(key: string): string {
    if (key === "api_recovery_enabled") {
        return "claude_api_recovery";
    }
    if (key === "external_reviews") {
        return "codex_reviews";
    }
    return key;
}

/**
 * 从公开键或数据库列名读取显式设置
 * @param stored 已存配置
 * @param key 公开配置键
 */
function explicitValue(stored: Record<string, string>, key: string) {
    const column = CONFIG_KEYS[key]!.column;
    if (Object.hasOwn(stored, key)) {
        return stored[key];
    }
    return Object.hasOwn(stored, column) ? stored[column] : undefined;
}

/**
 * 读取配置值并应用默认回落
 *
 * @param key 配置键
 * @param env 路径环境变量
 * @returns 当前配置值；未知键返回 null
 */
export function getConfigValue(key: string, env: Readonly<NodeJS.ProcessEnv> = process.env): string | null {
    if (!isKnownKey(key)) {
        return null;
    }
    return resolveGet(validatedSettings(readUserConfig(env)).stored, key);
}

/**
 * 在一次写入中应用多项配置变更
 *
 * @param changes 配置变更
 * @param env 路径环境变量
 * @param batch 同批确认的复核、并发和清单变更
 */
export function applyConfigChanges(
    changes: readonly InteractiveConfigChange[],
    env: Readonly<NodeJS.ProcessEnv> = process.env,
    batch?: ConfigBatch,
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
 * 判断配置键是否属于已知闭集
 *
 * @param key 配置键
 * @returns 配置键是否已定义
 */
function isKnownKey(key: string): boolean {
    return Object.hasOwn(CONFIG_KEYS, publicKey(key));
}

/**
 * 校验一次配置写入
 *
 * @param key 配置键
 * @param value 待写入值
 * @returns 校验错误；值有效时返回 null
 */
export function validateSet(key: string, value: string): string | null {
    if (!isKnownKey(key)) {
        return `unknown key "${key}" (known: ${Object.keys(CONFIG_KEYS).join(", ")})`;
    }
    const spec = CONFIG_KEYS[publicKey(key)]!;
    if (!spec.values.includes(value)) {
        return `illegal value "${value}" for "${key}" (allowed: ${spec.values.join(" | ")})`;
    }
    return null;
}

/**
 * 解析配置键的当前值
 *
 * @param stored 已存配置
 * @param key 配置键
 * @returns 已存值或默认值；未知键返回 null
 */
export function resolveGet(stored: Record<string, string>, key: string): string | null {
    if (!isKnownKey(key)) {
        return null;
    }
    const name = publicKey(key);
    return explicitValue(stored, name) ?? CONFIG_KEYS[name]!.default;
}

/**
 * 解析全部配置键的当前值和来源
 *
 * @param stored 已存配置
 * @returns 配置键、当前值和来源列表
 */
function resolveList(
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
 * 生成交互配置菜单使用的配置规范
 *
 * @param stored 已存配置
 * @returns 带交互标签的配置规范列表
 */
export function resolveInteractiveConfigSpecs(
    stored: Record<string, string>,
): InteractiveConfigSpec[] {
    return Object.entries(CONFIG_KEYS)
        .filter(([, spec]) => spec.label !== undefined)
        .map(([key, spec]) => ({
            key,
            label: spec.label!,
            current: resolveGet(stored, key)!,
            defaultValue: spec.default,
            source: explicitValue(stored, key) !== undefined ? "set" : "default",
            values: spec.values,
        }));
}

/**
 * 生成当前已存配置对应的交互配置规范
 *
 * @returns 当前配置规范列表
 */
export function currentInteractiveConfigSpecs(): InteractiveConfigSpec[] {
    return resolveInteractiveConfigSpecs(validatedSettings(readUserConfig()).stored);
}

/**
 * 列出全部配置键的默认值
 *
 * @returns 配置键和默认值列表
 */
function resolveDefaults(): Array<{key: string; value: string}> {
    return Object.entries(CONFIG_KEYS).map(([key, spec]) => ({
        key,
        value: spec.default,
    }));
}

/**
 * 将指定列还原为命令值
 * @param row 用户配置行
 * @param key 已知配置键
 */
function storedValue(row: UserConfigRow, key: string): string {
    const spec = CONFIG_KEYS[key]!;
    const raw = row[spec.column];
    if (spec.values.includes("true") && raw !== 0 && raw !== 1) {
        throw new Error(`config: invalid stored flag for "${key}"`);
    }
    const value = typeof raw === "number" ? String(raw === 1) : raw;
    const error = validateSet(key, value);
    if (error) {
        throw new Error(`config: ${error}`);
    }
    return value;
}

/**
 * 校验六个已知配置项并返回显式设置的值
 * @param row 已读取的用户配置行
 */
function validatedSettings(row: UserConfigRow | null) {
    const stored: Record<string, string> = {};
    const explicit = new Set<string>(JSON.parse(row?.explicit_keys_json ?? "[]"));
    if (row) {
        for (const [key, spec] of Object.entries(CONFIG_KEYS)) {
            const value = storedValue(row, key);
            if (explicit.has(spec.column)) {
                stored[key] = value;
            }
        }
    }
    return {stored, explicit};
}

/**
 * 用已存清单展示候选，缺库和旧库均返回空清单
 * @param root 状态根目录
 */
function storedCatalog(root: string) {
    if (!existsSync(paraxDbPath(root))) {
        return [];
    }
    return withParaxDbReadOnly(root, (db, version) => version < 3 ? [] : readAgentCatalog(db), "snapshot") ?? [];
}

/**
 * 在目标清单内定位手选或推荐项，首播前用同一规则校验候选
 * @param catalogs 内存候选或事务内的字典
 * @param choice 宿主选择
 */
function selection(catalogs: AgentCatalog[], choice: ReviewChoice) {
    const models = catalogs.find(list => list.agent === choice.target)!.models;
    const model = models.find(row => choice.model === undefined
        ? row.is_default
        : row.code.trim().toLowerCase() === choice.model.trim().toLowerCase());
    if (!model) {
        throw new Error(`Unknown model for ${choice.target}: ${choice.model}`);
    }
    const level = model.efforts.find(row => choice.effort === undefined
        ? row.is_default
        : row.effort.trim().toLowerCase() === choice.effort.trim().toLowerCase());
    if (!level && choice.effort !== undefined) {
        throw new Error(`Unknown effort for ${model.code}: ${choice.effort}`);
    }
    if (model.id) {
        return {review_model_id: model.id, review_effort_id: level?.id ?? null,
            review_model_manual: choice.model === undefined ? 0 : 1,
            review_effort_manual: choice.effort === undefined ? 0 : 1} as const;
    }
}

// 直接命令与交互菜单共用同一组列更新
type SettingChange = {key: string; action: "reset"} | {key: string; action: "set"; value: string};

/**
 * 事务外备齐候选，确认后整批写入字典、路由和偏好
 * @param changes 已校验的配置变更或附加规则原文
 * @param env 路径环境变量
 * @param batch 同批确认的其他配置
 */
function saveChanges(changes: readonly SettingChange[], env = process.env, batch?: ConfigBatch) {
    const root = paraxStateRoot(env);
    const reviews = batch?.reviews ?? [];
    let prepared = batch?.catalogs;
    if (!prepared && (reviews.length || batch?.refresh)) {
        const seeded = !!storedCatalog(root).length;
        if (!seeded || batch?.refresh) {
            prepared = prepareAgentCatalog(batch?.refresh, seeded, env);
        }
    }
    if (prepared && !batch?.refresh) {
        for (const choice of reviews) {
            selection(prepared, choice);
        }
    }
    return withParaxDb(root, db => withTransaction(db, () => {
        let result;
        if (batch?.refresh) {
            result = refreshAgentCatalog(db, batch.refresh, env, prepared);
        } else if (reviews.length) {
            ensureAgentCatalog(db, env, prepared);
        }
        if (reviews.length) {
            const catalogs = readAgentCatalog(db);
            for (const choice of reviews) {
                setReviewRoute(db, choice.host, choice.target, selection(catalogs, choice));
            }
        }
        if (changes.length) {
            writeSettings(db, changes);
        }
        if (batch?.concurrency !== undefined) {
            setMaxConcurrency(db, batch.concurrency);
        }
        return result;
    }));
}

/**
 * 合并选中列及显式键
 * @param db 批量写入连接
 * @param changes 本次设置或重置的列
 */
function writeSettings(db: Database, changes: readonly SettingChange[]) {
    const {userId} = ensureLocalIdentity(db);
    const now = utcNow();
    const row = db.query<UserConfigRow, [string]>("SELECT * FROM parax_user_configs WHERE user_id = ?").get(userId);
    const {explicit} = validatedSettings(row);
    const patch = new Map<keyof UserConfigRow, string | number>();
    for (const change of changes) {
        if (change.key === "careful_patterns" && change.action === "set") {
            patch.set("careful_patterns", change.value);
            continue;
        }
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

// CLI 接受的配置子命令
export const CONFIG_SUBCOMMANDS = [
    "get",
    "set",
    "reset",
    "list",
    "defaults",
    "is-set",
    "careful-patterns",
    "show",
    "review",
    "refresh",
    "concurrency",
] as const;
// 配置命令帮助文本
const CONFIG_USAGE = [
    `Usage: parax config [${CONFIG_SUBCOMMANDS.join("|")}] [arguments]`,
    "",
    "  parax config                         interactive editor (TTY only)",
    "  parax config list                    show effective values and sources",
    "  parax config defaults                show implicit defaults",
    "  parax config get <key>               print an effective value",
    "  parax config set <key> <value>       store an explicit value",
    "  parax config reset <key>             remove the explicit value",
    "  parax config is-set <key>            report whether a value is explicit",
    "  parax config careful-patterns <get|set|clear> <--project|--global>  set reads stdin",
    "  parax config show [--agent H] [--json]",
    "  parax config review H --reset | H T [M [E]] | H T --effort E",
    "  parax config refresh [H|all]",
    "  parax config concurrency [N]",
].join("\n");
// 配置子命令
type ConfigSubcommand = (typeof CONFIG_SUBCOMMANDS)[number];

// 已解析的配置命令参数
type ConfigArgs =
    | {cmd: "show"; agent?: AgentName; json: boolean; ignoredArgs: string[]}
    | {cmd: "review"; choice: ReviewChoice; ignoredArgs: string[]}
    | {cmd: "refresh"; scope: AgentName | "all"; ignoredArgs: string[]}
    | {cmd: "concurrency"; limit?: number; ignoredArgs: string[]}
    | {cmd: "careful-patterns"; action: "get" | "set" | "clear"; scope: "--global" | "--project"; ignoredArgs: string[]}
    | {cmd: "get" | "is-set" | "reset"; key: string; ignoredArgs: string[]}
    | {cmd: "set"; key: string; value: string; ignoredArgs: string[]}
    | {cmd: "list" | "defaults"; ignoredArgs: string[]};

// 通用命令参数解析结果
type ArgvParseResult<T> =
    | {ok: true; value: T}
    | {ok: false; error: string};

/**
 * 判断文本是否为配置子命令
 *
 * @param command 待检查文本
 * @returns 文本是否属于子命令闭集
 */
function isSubcommand(command: string): command is ConfigSubcommand {
    return (CONFIG_SUBCOMMANDS as readonly string[]).includes(command);
}

/**
 * 判断文本是否是文档中的参数占位符
 *
 * @param value 待检查文本
 * @returns 文本是否含占位符语法
 */
function isPlaceholder(value: string): boolean {
    return /^[<{$]/.test(value) || value.includes("{{");
}

/**
 * 解析配置命令的完整参数
 *
 * @param argv 命令行参数
 * @param options 占位符解析选项
 * @returns 解析后的子命令参数或错误
 */
export function parseConfigArgv(
    argv: readonly string[],
    options: {allowPlaceholders?: boolean} = {},
): ArgvParseResult<ConfigArgs> {
    const [rawCommand = "", ...args] = argv;
    if (!isSubcommand(rawCommand)) {
        return {
            ok: false,
            error: `unknown subcommand (${CONFIG_SUBCOMMANDS.join(" | ")})`,
        };
    }
    const placeholder = options.allowPlaceholders && args.length === 1 && args[0] === "$@";
    /**
     * 只接受已登记的工具名
     * @param value 命令行传入的宿主或复核目标
     */
    const agentName = (value?: string) => AGENT_NAMES.find(agent => agent === value);
    if (rawCommand === "show") {
        let agent: AgentName | undefined;
        let json = false;
        for (let i = 0; !placeholder && i < args.length; i++) {
            if (args[i] === "--json" && !json) {
                json = true;
            } else if (args[i] === "--agent" && !agent) {
                const name = args[++i];
                agent = options.allowPlaceholders && name === "<H>" ? "claude" : agentName(name);
                if (!agent) {
                    return {ok: false, error: "expected --agent <claude|codex|agy>"};
                }
            } else {
                return {ok: false, error: "expected show [--agent H] [--json]"};
            }
        }
        return {ok: true, value: {cmd: rawCommand, agent, json, ignoredArgs: []}};
    }
    if (rawCommand === "concurrency") {
        const limit = placeholder || (options.allowPlaceholders && args[0] === "<N>") ? undefined : args[0];
        if (args.length > 1 || (limit !== undefined && !/^[1-9]\d*$/.test(limit))) {
            return {ok: false, error: "expected concurrency [positive integer]"};
        }
        return {ok: true, value: {cmd: rawCommand, limit: limit === undefined ? undefined : Number(limit), ignoredArgs: []}};
    }
    if (rawCommand === "refresh") {
        const scope = placeholder || args[0] === undefined || args[0] === "all" || (options.allowPlaceholders && args[0] === "<H>")
            ? "all" : agentName(args[0]);
        if (!scope || args.length > 1) {
            return {ok: false, error: "expected refresh [claude|codex|agy|all]"};
        }
        return {ok: true, value: {cmd: rawCommand, scope, ignoredArgs: []}};
    }
    if (rawCommand === "review") {
        const [h, t, model, effort] = placeholder ? ["<H>", "<T>"] : args;
        const host = options.allowPlaceholders && h === "<H>" ? AGENT_NAMES.find(name => name !== t) : agentName(h);
        const target = host && (t === "--reset" || (options.allowPlaceholders && t === "<T>"))
            ? DEFAULT_EXTERNAL_AGENT[host] : agentName(t);
        const effortOnly = model === "--effort";
        if (!host || !target || target === host || args.length > 4 || (t === "--reset" && args.length !== 2)
            || (effortOnly && !effort)
            || args.slice(2).some((arg, index) => !arg.trim() || (arg.startsWith("-") && !(index === 0 && effortOnly)))) {
            return {ok: false, error: "expected review H --reset | H T [M [E]] | H T --effort E (distinct agents)"};
        }
        return {ok: true, value: {cmd: rawCommand, choice: {host, target, model: effortOnly ? undefined : model, effort}, ignoredArgs: []}};
    }
    if (rawCommand === "careful-patterns") {
        const [action, scope] = args;
        if (args.length !== 2 || (action !== "get" && action !== "set" && action !== "clear")
            || (scope !== "--global" && scope !== "--project")) {
            return {ok: false, error: "expected careful-patterns <get|set|clear> <--project|--global>"};
        }
        return {ok: true, value: {cmd: rawCommand, action, scope, ignoredArgs: []}};
    }
    if (rawCommand === "list" || rawCommand === "defaults") {
        return {
            ok: true,
            value: {
                cmd: rawCommand,
                ignoredArgs: args,
            },
        };
    }
    const key = args[0] ?? "";
    if (!(options.allowPlaceholders && isPlaceholder(key)) && !isKnownKey(key)) {
        return {
            ok: false,
            error: `unknown key "${key}"`,
        };
    }
    if (rawCommand === "get" || rawCommand === "is-set" || rawCommand === "reset") {
        return {
            ok: true,
            value: {
                cmd: rawCommand,
                key,
                ignoredArgs: args.slice(1),
            },
        };
    }
    const value = args[1] ?? "";
    const placeholderAllowed = options.allowPlaceholders
        && (isPlaceholder(key) || isPlaceholder(value));
    if (!placeholderAllowed) {
        const error = validateSet(key, value);
        if (error) {
            return {ok: false, error};
        }
    }
    return {
        ok: true,
        value: {
            cmd: rawCommand,
            key,
            value,
            ignoredArgs: args.slice(2),
        },
    };
}

/**
 * 只探测选中的工具，跟随时隐藏字典里用于关联的推荐值
 * @param root 状态根目录
 * @param agent 可选的工具和宿主过滤条件
 * @param env 工具运行环境
 */
function overview(root: string, agent?: AgentName, env = process.env) {
    const catalogs = storedCatalog(root);
    const tools = AGENT_NAMES.filter(name => !agent || agent === name).map(name => ({
        ...probeAgentVersion(name, env),
        models: (catalogs.find(list => list.agent === name)?.models ?? []).map(({code, display_name, is_default, efforts}) => ({
            code, name: display_name, recommended: !!is_default,
            efforts: efforts.map(level => ({effort: level.effort, recommended: !!level.is_default})),
        })),
    }));
    const reviews = readReviewRoutes(root).filter(row => !agent || row.host === agent).map(row => ({
        host: row.host, target: row.target,
        model: row.modelManual ? row.model! : undefined,
        effort: row.effortManual ? row.effort! : undefined,
    }));
    const stored = validatedSettings(readUserConfig(env)).stored;
    return {catalogs, tools, reviews, stored, concurrency: readMaxConcurrency(root)};
}

/**
 * 列出工具的实时版本和清单推荐项
 * @param tools 本次查询的工具
 */
function toolSummary(tools: ReturnType<typeof overview>["tools"]) {
    return tools.map(tool => [
        `${tool.agent}: ${tool.error ?? tool.version ?? "not installed"}`,
        ...tool.models.map(model => {
            const levels = model.efforts.map(level => level.effort + (level.recommended ? " (recommended)" : ""));
            return `  ${model.code}${model.recommended ? " (recommended)" : ""}: ${levels.join(", ") || "no efforts"}`;
        }),
    ].join("\n")).join("\n");
}

/**
 * 显示复核选择，不推测工具运行时取值
 * @param row 宿主复核设置
 */
function reviewSummary(row: ReviewChoice) {
    const model = row.model ? `manual ${row.model}` : "follow";
    const effort = row.effort ? `manual ${row.effort}` : "follow";
    return `${row.host} → ${row.target}: model ${model}, effort ${effort}`;
}

/**
 * 展示配置快照并一次保存终端确认的全部选择
 * @param api 可注入的终端提示接口
 * @param env 配置和工具的运行环境
 */
export async function editConfig(api?: PromptApi, env = process.env) {
    const {promptForConfigChanges, showRefreshResult} = await loadEditor();
    const root = paraxStateRoot(env);
    const {tools, catalogs, stored, reviews, concurrency} = overview(root, undefined, env);
    const batch = await promptForConfigChanges({
        specs: resolveInteractiveConfigSpecs(stored), tools: toolSummary(tools), catalogs, reviews, concurrency, reviewSummary,
        seed: () => prepareAgentCatalog(undefined, false, env),
        /**
         * 用同一份候选预览并提交刷新
         * @param scope 刷新的工具范围
         */
        refresh(scope) {
            const candidates = prepareAgentCatalog(scope, !!catalogs.length, env);
            return {candidates, preview: previewAgentCatalog(root, candidates)};
        },
    }, api);
    if (batch) {
        const result = applyConfigChanges(batch.changes, env, batch);
        if (result) {
            showRefreshResult(result, new Map(batch.reviews.map(row => [row.host, reviewSummary(row)])), api);
        }
        process.stdout.write("Saved configuration\n");
    }
}

/**
 * 执行一个配置子命令
 *
 * @param argv 命令行参数
 * @returns 进程退出码
 */
function dispatch(argv: readonly string[]): number {
    const parsed = parseConfigArgv(argv);
    if (!parsed.ok) {
        process.stderr.write(`config: ${parsed.error}\n`);
        return 1;
    }
    const args = parsed.value;
    switch (args.cmd) {
        case "show": {
            const {tools, reviews, stored, concurrency} = overview(paraxStateRoot(), args.agent);
            const settings = resolveList(stored);
            if (args.json) {
                console.log(JSON.stringify({
                    tools,
                    reviews: reviews.map(row => ({
                        ...row,
                        model: row.model ? {manual: row.model} : "follow",
                        effort: row.effort ? {manual: row.effort} : "follow",
                    })),
                    settings,
                    concurrency,
                }));
            } else {
                console.log([
                    "Local tools", toolSummary(tools),
                    "Cross-host review", ...reviews.map(reviewSummary),
                    "Global settings", ...settings.map(row => `${row.key}: ${row.value} (${row.source})`),
                    `Concurrency: ${concurrency}`,
                ].join("\n"));
            }
            return 0;
        }
        case "review": {
            saveChanges([], process.env, {reviews: [args.choice]});
            return 0;
        }
        case "refresh": {
            console.log(JSON.stringify(saveChanges([], process.env, {refresh: args.scope})));
            return 0;
        }
        case "concurrency": {
            if (args.limit === undefined) {
                process.stdout.write(String(readMaxConcurrency(paraxStateRoot())));
            } else {
                saveChanges([], process.env, {concurrency: args.limit});
            }
            return 0;
        }
        case "careful-patterns": {
            const slug = args.scope === "--project" ? deriveSlug() : null;
            if (slug === "unknown") {
                throw new Error("config: cannot identify the current project");
            }
            if (args.action === "get") {
                process.stdout.write(slug ? readProjectCarefulPatterns(slug) : readUserConfig()?.careful_patterns ?? "");
                return 0;
            }
            const text = args.action === "set" ? readFileSync(0, "utf8") : "";
            if (slug) {
                writeProjectCarefulPatterns(slug, text, process.env, process.cwd());
            } else {
                saveChanges([{action: "set", key: "careful_patterns", value: text}]);
            }
            return 0;
        }
        case "get": {
            process.stdout.write(getConfigValue(args.key)!);
            return 0;
        }
        case "set": {
            saveChanges([{action: "set", key: args.key, value: args.value}]);
            return 0;
        }
        case "reset": {
            saveChanges([{action: "reset", key: args.key}]);
            return 0;
        }
        case "list": {
            process.stdout.write(JSON.stringify(resolveList(validatedSettings(readUserConfig()).stored)));
            return 0;
        }
        case "defaults": {
            process.stdout.write(JSON.stringify(resolveDefaults()));
            return 0;
        }
        case "is-set": {
            const isSet = validatedSettings(readUserConfig()).stored[publicKey(args.key)] !== undefined;
            process.stdout.write(isSet ? "true" : "false");
            return 0;
        }
    }
}

/**
 * 执行配置命令或交互配置入口
 *
 * @returns 配置流程完成后的 Promise
 */
async function main(): Promise<void> {
    const argv = process.argv.slice(2);
    if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
        process.stdout.write(`${CONFIG_USAGE}\n`);
        return;
    }
    if (argv.length > 0) {
        process.exitCode = dispatch(argv);
        return;
    }

    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        process.stderr.write(
            "parax config: no interactive terminal; use parax config "
            + "list|get|set|reset|defaults|is-set|careful-patterns|show|review|refresh|concurrency\n",
        );
        process.exitCode = 1;
        return;
    }

    await editConfig();
}

if (import.meta.main) {
    try {
        await main();
    } catch (error) {
        process.stderr.write(`${(error as Error).message.replace(/[\r\n]+/g, " ")}\n`);
        process.exitCode = 1;
    }
}
