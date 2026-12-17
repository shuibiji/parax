/**
 * @fileoverview 读写并校验全局用户配置
 */
import {readFileSync} from "node:fs";

import {ensureLocalIdentity, newId, utcNow, withParaxDb, withTransaction, type UserConfigRow} from "../lib/db";
import type {
    InteractiveConfigChange,
    InteractiveConfigSpec,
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
    return validatedSettings(readUserConfig(env)).stored[key] ?? CONFIG_KEYS[key]!.default;
}

/**
 * 在一次写入中应用多项配置变更
 *
 * @param changes 配置变更
 * @param env 路径环境变量
 */
export function applyConfigChanges(
    changes: readonly InteractiveConfigChange[],
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): void {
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
    saveChanges(changes, env);
}

/**
 * 判断配置键是否属于已知闭集
 *
 * @param key 配置键
 * @returns 配置键是否已定义
 */
function isKnownKey(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(CONFIG_KEYS, key);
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
    const spec = CONFIG_KEYS[key]!;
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
    if (Object.prototype.hasOwnProperty.call(stored, key)) {
        return stored[key]!;
    }
    return CONFIG_KEYS[key]!.default;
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
            source: Object.prototype.hasOwnProperty.call(stored, key) ? "set" : "default",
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
 * 合并本次选择的列，在同一事务内一次写入
 * @param changes 已校验的配置变更或附加规则原文
 * @param env 路径环境变量
 */
function saveChanges(
    changes: readonly ({key: string; action: "reset"} | {key: string; action: "set"; value: string})[],
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): void {
    withParaxDb(paraxStateRoot(env), (db) => withTransaction(db, () => {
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
            const spec = CONFIG_KEYS[change.key]!;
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
    }));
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
] as const;
// 配置命令帮助文本
const CONFIG_USAGE = [
    "Usage: parax config [get|set|reset|list|defaults|is-set|careful-patterns] [arguments]",
    "",
    "  parax config                         interactive editor (TTY only)",
    "  parax config list                    show effective values and sources",
    "  parax config defaults                show implicit defaults",
    "  parax config get <key>               print an effective value",
    "  parax config set <key> <value>       store an explicit value",
    "  parax config reset <key>             remove the explicit value",
    "  parax config is-set <key>            report whether a value is explicit",
    "  parax config careful-patterns <get|set|clear> <--project|--global>  set reads stdin",
].join("\n");
// 配置子命令
type ConfigSubcommand = (typeof CONFIG_SUBCOMMANDS)[number];

// 已解析的配置命令参数
type ConfigArgs =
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
            const isSet = validatedSettings(readUserConfig()).stored[args.key] !== undefined;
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
            "parax config: no interactive terminal; use parax config list|get|set|reset|defaults|is-set\n",
        );
        process.exitCode = 1;
        return;
    }

    const {promptForConfigChanges} = await loadEditor();
    const changes = await promptForConfigChanges(currentInteractiveConfigSpecs());
    if (changes === null || changes.length === 0) {
        return;
    }
    applyConfigChanges(changes);
    process.stdout.write(`Saved ${changes.length} ${changes.length === 1 ? "setting" : "settings"}\n`);
}

if (import.meta.main) {
    try {
        await main();
    } catch (error) {
        process.stderr.write(`${(error as Error).message.replace(/[\r\n]+/g, " ")}\n`);
        process.exitCode = 1;
    }
}
