/**
 * @fileoverview 读写并校验全局用户配置
 */
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import type {
    InteractiveConfigChange,
    InteractiveConfigSpec,
} from "../lib/interactive-prompts.ts";
import {paraxStateRoot} from "../lib/project-settings.ts";

/**
 * 仅在终端编辑时加载提示库
 */
const loadEditor = () => import("../lib/interactive-prompts.ts");

// 单个配置键的默认值、取值范围和菜单标签
interface KeySpec {
    default: string;
    values: readonly string[];
    label?: string;
}

// 配置键及其默认值、闭集和菜单标签
const CONFIG_KEYS: Record<string, KeySpec> = {
    routing_declined: {
        default: "false",
        values: ["true", "false"],
    },
    branch_naming_default: {
        default: "ask",
        values: ["ask", "smart"],
        label: "Branch creation",
    },
    update_check: {
        default: "true",
        values: ["true", "false"],
        label: "Automatic update checks",
    },
    claude_api_recovery: {
        default: "true",
        values: ["true", "false"],
        label: "Claude API failure recovery",
    },
    codex_reviews: {
        default: "enabled",
        values: ["enabled", "disabled"],
        label: "Codex second-opinion reviews",
    },
    skip_eng_review: {
        default: "false",
        values: ["true", "false"],
        label: "Skip manual engineering review recommendations and waive the Dashboard engineering review requirement",
    },
};

/**
 * 读取配置值并应用默认回落
 *
 * @param key 配置键
 * @returns 当前配置值；未知键返回 null
 */
export function getConfigValue(key: string): string | null {
    return resolveGet(loadStored().stored, key);
}

/**
 * 在一次写入中应用多项配置变更
 *
 * @param changes 配置变更
 */
export function applyConfigChanges(changes: readonly InteractiveConfigChange[]): void {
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
    saveChanges(changes);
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
    return resolveInteractiveConfigSpecs(loadStored().stored);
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
 * 获取配置文件路径
 *
 * @returns 配置文件路径
 */
function configPath(): string {
    return join(paraxStateRoot(), "config.json");
}

/**
 * 读取原文并筛出已知配置键
 * @param target 配置文件路径
 */
function loadStored(target = configPath()): {stored: Record<string, string>; raw?: string} {
    let raw: string;
    try {
        raw = readFileSync(target, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return {stored: {}};
        }
        throw new Error(`config: cannot read ${target}: ${(error as Error).message}`);
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw) as unknown;
    } catch (error) {
        throw new Error(
            `config: ${target} is not valid JSON: ${(error as Error).message}`,
        );
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error(`config: ${target} must contain one JSON object`);
    }
    const stored: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (!isKnownKey(key)) {
            continue;
        }
        if (typeof value !== "string") {
            throw new Error(`config: stored value for "${key}" must be a string`);
        }
        const error = validateSet(key, value);
        if (error) {
            throw new Error(`config: ${error}`);
        }
        stored[key] = value;
    }
    return {stored, raw};
}

/**
 * 在同一把锁内合并配置，仅在保存内容变化时替换文件
 * @param changes 已校验的配置变更
 */
function saveChanges(changes: readonly ({key: string; action: "reset"} | {key: string; action: "set"; value: string})[]): void {
    const target = configPath();
    withFileLock(target, "config", () => {
        const {stored, raw} = loadStored(target);
        for (const change of changes) {
            if (change.action === "reset") {
                delete stored[change.key];
            } else {
                stored[change.key] = change.value;
            }
        }
        const content = `${JSON.stringify(stored, null, 2)}\n`;
        if (content !== raw) {
            writeFileAtomic(target, content);
        }
    });
}

// CLI 接受的配置子命令
export const CONFIG_SUBCOMMANDS = [
    "get",
    "set",
    "reset",
    "list",
    "defaults",
    "is-set",
] as const;
// 配置命令帮助文本
const CONFIG_USAGE = [
    "Usage: parax config [get|set|reset|list|defaults|is-set] [arguments]",
    "",
    "  parax config                         interactive editor (TTY only)",
    "  parax config list                    show effective values and sources",
    "  parax config defaults                show implicit defaults",
    "  parax config get <key>               print an effective value",
    "  parax config set <key> <value>       store an explicit value",
    "  parax config reset <key>             remove the explicit value",
    "  parax config is-set <key>            report whether a value is explicit",
].join("\n");
// 配置子命令
type ConfigSubcommand = (typeof CONFIG_SUBCOMMANDS)[number];

// 已解析的配置命令参数
type ConfigArgs =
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
        case "get": {
            process.stdout.write(resolveGet(loadStored().stored, args.key)!);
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
            process.stdout.write(JSON.stringify(resolveList(loadStored().stored)));
            return 0;
        }
        case "defaults": {
            process.stdout.write(JSON.stringify(resolveDefaults()));
            return 0;
        }
        case "is-set": {
            const isSet = Object.prototype.hasOwnProperty.call(loadStored().stored, args.key);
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
