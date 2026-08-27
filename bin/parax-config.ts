/**
 * @fileoverview 读写并校验全局用户配置
 */
import {randomUUID} from "node:crypto";
import {
    existsSync,
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {homedir} from "node:os";
import {dirname} from "node:path";

import type {
    InteractiveConfigChange,
    InteractiveConfigSpec,
} from "../lib/interactive-prompts.ts";
import {
    normalizeBranchNamingMode,
    paraxStateRoot,
} from "../lib/project-settings.ts";
import {uiText} from "../lib/ui-locale.ts";

// 单个配置键的默认值、取值范围和交互状态
interface KeySpec {
    default: string;
    values: readonly string[] | "freeform";
    interactive?: boolean;
}

// 配置键及其默认值、闭集和交互状态
const CONFIG_KEYS: Record<string, KeySpec> = {
    explain_level: {
        default: "default",
        values: ["default", "terse"],
        interactive: true,
    },
    tui_language: {
        default: "auto",
        values: ["auto", "en", "zh-CN"],
        interactive: true,
    },
    // 旧版共用拒绝值继续作为两个宿主尚未单独设置时的回退
    routing_declined: {
        default: "false",
        values: ["true", "false"],
    },
    routing_declined_claude: {
        default: "false",
        values: ["true", "false"],
    },
    routing_declined_codex: {
        default: "false",
        values: ["true", "false"],
    },
    artifact_scope_default: {
        default: "local",
        values: ["local", "shared"],
        interactive: true,
    },
    branch_naming_default: {
        default: "ask",
        values: ["ask", "smart"],
        interactive: true,
    },
    update_check: {
        default: "true",
        values: ["true", "false"],
        interactive: true,
    },
    auto_upgrade: {
        default: "false",
        values: ["true", "false"],
        interactive: true,
    },
    claude_api_recovery: {
        default: "true",
        values: ["true", "false"],
        interactive: true,
    },
    codex_reviews: {
        default: "enabled",
        values: ["enabled", "disabled"],
        interactive: true,
    },
    question_tuning: {
        default: "false",
        values: ["true", "false"],
        interactive: true,
    },
    // 跨项目经验只读取其他项目中由用户明确提供的条目
    cross_project_learnings: {
        default: "false",
        values: ["true", "false"],
        interactive: true,
    },
    // 工作区根目录可设为字面值 null 以关闭同级工作区扫描
    workspace_root: {
        default: `${homedir()}/conductor/workspaces`,
        values: "freeform",
        interactive: true,
    },
};

/**
 * 读取配置值并应用默认回落
 *
 * @param key 配置键
 * @returns 当前配置值；未知键返回 null
 */
export function getConfigValue(key: string): string | null {
    return resolveGet(loadStored(), key);
}

/**
 * 校验并写入一个配置值
 *
 * @param key 配置键
 * @param value 待写入值
 */
export function setConfigValue(key: string, value: string): void {
    const error = validateSet(key, value);
    if (error) {
        throw new Error(`config: ${error}`);
    }
    withConfigLock(() => {
        const stored = loadStored();
        stored[key] = value;
        saveStored(stored);
    });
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
    withConfigLock(() => {
        const stored = loadStored();
        for (const change of changes) {
            if (change.action === "reset") {
                delete stored[change.key];
            } else {
                stored[change.key] = change.value;
            }
        }
        saveStored(stored);
    });
}

/**
 * 判断配置键是否由用户显式设置
 *
 * @param key 配置键
 * @returns 键是否存在于已存配置中
 */
export function isConfigValueSet(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(loadStored(), key);
}

/**
 * 展开路径开头的用户主目录缩写
 *
 * @param path 待展开路径
 * @returns 展开后的路径
 */
function expand(path: string): string {
    if (path === "~") {
        return homedir();
    }
    if (path.startsWith("~/")) {
        return `${homedir()}/${path.slice(2)}`;
    }
    return path;
}

/**
 * 判断配置键是否属于已知闭集
 *
 * @param key 配置键
 * @returns 配置键是否已定义
 */
export function isKnownKey(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(CONFIG_KEYS, key);
}

/**
 * 判断配置值是否符合键规范
 *
 * @param spec 配置键规范
 * @param value 待检查值
 * @returns 值是否有效
 */
export function isValueValid(spec: KeySpec, value: string): boolean {
    if (spec.values === "freeform") {
        return value.length > 0;
    }
    return spec.values.includes(value);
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
    if (!isValueValid(spec, value)) {
        if (spec.values === "freeform") {
            return `illegal value "${value}" for "${key}" (expected a non-empty path, or "null" to disable)`;
        }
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
        .filter(([, spec]) => spec.interactive === true)
        .map(([key, spec]) => ({
            key,
            label: uiText(`config.label.${key}`),
            current: resolveGet(stored, key)!,
            defaultValue: spec.default,
            source: Object.prototype.hasOwnProperty.call(stored, key) ? "set" : "default",
            values: spec.values,
        }));
}

/**
 * 生成当前交互配置并排除调用方不负责的键
 *
 * @param excludedKeys 不应展示的配置键
 * @returns 当前配置规范列表
 */
export function currentInteractiveConfigSpecs(
    excludedKeys: readonly string[] = [],
): InteractiveConfigSpec[] {
    const excluded = new Set(excludedKeys);
    return resolveInteractiveConfigSpecs(loadStored()).filter(
        ({key}) => !excluded.has(key),
    );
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
    return `${paraxStateRoot()}/config.json`;
}

// 配置锁重试间隔毫秒数
const CONFIG_LOCK_RETRY_MS = 25;
// 配置锁等待超时毫秒数
const CONFIG_LOCK_TIMEOUT_MS = 5_000;
// 无有效所有者的锁目录宽限毫秒数
const CONFIG_LOCK_OWNER_GRACE_MS = 1_000;

/**
 * 描述配置锁的所有者
 */
interface ConfigLockOwner {
    pid: number;
    token: string;
    createdAt: number;
}

/**
 * 读取并校验配置锁所有者
 *
 * @param lockDir 配置锁目录
 * @returns 有效所有者；记录缺失或无效时返回 null
 */
function readLockOwner(lockDir: string): ConfigLockOwner | null {
    try {
        const value = JSON.parse(readFileSync(`${lockDir}/owner.json`, "utf8")) as unknown;
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
            return null;
        }
        const owner = value as Partial<ConfigLockOwner>;
        if (
            !Number.isInteger(owner.pid)
            || owner.pid! <= 0
            || typeof owner.token !== "string"
            || owner.token.length === 0
            || typeof owner.createdAt !== "number"
            || !Number.isFinite(owner.createdAt)
        ) {
            return null;
        }
        return owner as ConfigLockOwner;
    } catch {
        return null;
    }
}

/**
 * 探测进程是否仍存活
 *
 * @param pid 进程编号
 * @returns 进程是否存在或不可探测
 */
function processIsAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

/**
 * 判断无有效所有者的锁目录是否超过宽限期
 *
 * @param lockDir 配置锁目录
 * @returns 锁目录是否足够旧
 */
function invalidOwnerIsOld(lockDir: string): boolean {
    try {
        return Date.now() - statSync(lockDir).mtimeMs >= CONFIG_LOCK_OWNER_GRACE_MS;
    } catch {
        return false;
    }
}

/**
 * 尝试独占回收失效的配置锁
 *
 * @param lockDir 配置锁目录
 * @returns 是否成功回收锁
 */
function reclaimStaleLock(lockDir: string): boolean {
    const observed = readLockOwner(lockDir);
    const unavailable = observed
        ? processIsAlive(observed.pid)
        : !invalidOwnerIsOld(lockDir);
    if (unavailable) {
        return false;
    }

    const reclaimDir = `${lockDir}/reclaim`;
    try {
        mkdirSync(reclaimDir);
    } catch {
        return false;
    }

    const current = readLockOwner(lockDir);
    if (current && processIsAlive(current.pid)) {
        rmSync(reclaimDir, {recursive: true, force: true});
        return false;
    }
    rmSync(lockDir, {recursive: true, force: true});
    return true;
}

/**
 * 在跨进程配置锁内执行写操作
 *
 * @param action 获得锁后执行的操作
 */
function withConfigLock(action: () => void): void {
    const target = expand(configPath());
    const lockDir = `${target}.lock`;
    const token = `${process.pid}-${randomUUID()}`;
    const deadline = Date.now() + CONFIG_LOCK_TIMEOUT_MS;
    mkdirSync(dirname(target), {recursive: true});

    while (true) {
        try {
            mkdirSync(lockDir);
            const owner: ConfigLockOwner = {
                pid: process.pid,
                token,
                createdAt: Date.now(),
            };
            try {
                writeFileSync(`${lockDir}/owner.json`, `${JSON.stringify(owner)}\n`, "utf8");
            } catch (error) {
                rmSync(lockDir, {recursive: true, force: true});
                throw error;
            }
            break;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
                throw error;
            }
            reclaimStaleLock(lockDir);
            if (Date.now() >= deadline) {
                throw new Error(`config: timed out waiting for config lock ${lockDir}`);
            }
            Bun.sleepSync(CONFIG_LOCK_RETRY_MS);
        }
    }

    try {
        action();
    } finally {
        if (readLockOwner(lockDir)?.token === token) {
            rmSync(lockDir, {recursive: true, force: true});
        }
    }
}

/**
 * 读取并清理已存配置
 *
 * @returns 有效的字符串配置映射
 */
function loadStored(): Record<string, string> {
    const target = expand(configPath());
    if (!existsSync(target)) {
        return {};
    }
    let raw: string;
    try {
        raw = readFileSync(target, "utf8");
    } catch {
        process.stderr.write(
            `[warn] config: cannot read ${target} — falling back to defaults\n`,
        );
        return {};
    }
    try {
        const parsed = JSON.parse(raw) as unknown;
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            return {};
        }
        const stored: Record<string, string> = {};
        for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof value !== "string") {
                continue;
            }
            if (key === "branch_naming_default") {
                const normalized = normalizeBranchNamingMode(value);
                if (normalized) {
                    stored[key] = normalized;
                    continue;
                }
            }
            // 已知键的非法值告警后按未设置处理
            if (isKnownKey(key) && !isValueValid(CONFIG_KEYS[key]!, value)) {
                // 序列化非法值，避免控制字符伪造额外告警行
                const defaultValue = CONFIG_KEYS[key]!.default;
                process.stderr.write(
                    `[warn] config: illegal value ${JSON.stringify(value)} for "${key}" — using default "${defaultValue}"\n`,
                );
                continue;
            }
            stored[key] = value;
        }
        const legacyLanguage = stored.ui_language;
        delete stored.ui_language;
        if (
            !Object.prototype.hasOwnProperty.call(stored, "tui_language")
            && legacyLanguage !== undefined
            && isValueValid(CONFIG_KEYS.tui_language!, legacyLanguage)
        ) {
            stored.tui_language = legacyLanguage;
        }
        return stored;
    } catch {
        process.stderr.write(
            `[warn] config: ${target} is not valid JSON — falling back to defaults\n`,
        );
        return {};
    }
}

/**
 * 原子写入完整配置映射
 *
 * @param stored 待保存配置
 */
function saveStored(stored: Record<string, string>): void {
    const target = expand(configPath());
    const content = `${JSON.stringify(stored, null, 2)}\n`;
    if (existsSync(target)) {
        try {
            if (readFileSync(target, "utf8") === content) {
                return;
            }
        } catch {
            // 忽略读取异常并继续写入
        }
    }
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
        mkdirSync(dirname(target), {recursive: true});
        writeFileSync(temp, content, "utf8");
        renameSync(temp, target);
    } catch (error) {
        rmSync(temp, {force: true});
        process.stderr.write(
            `[warn] config: cannot write ${target} — ${(error as Error).message}\n`,
        );
        throw error;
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
export type ArgvParseResult<T> =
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
            process.stdout.write(resolveGet(loadStored(), args.key)!);
            return 0;
        }
        case "set": {
            withConfigLock(() => {
                const stored = loadStored();
                stored[args.key] = args.value;
                saveStored(stored);
            });
            return 0;
        }
        case "reset": {
            withConfigLock(() => {
                const stored = loadStored();
                delete stored[args.key];
                saveStored(stored);
            });
            return 0;
        }
        case "list": {
            process.stdout.write(JSON.stringify(resolveList(loadStored())));
            return 0;
        }
        case "defaults": {
            process.stdout.write(JSON.stringify(resolveDefaults()));
            return 0;
        }
        case "is-set": {
            const isSet = Object.prototype.hasOwnProperty.call(loadStored(), args.key);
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

    const {promptForConfigChanges} = await import("../lib/interactive-prompts.ts");
    const changes = await promptForConfigChanges(
        resolveInteractiveConfigSpecs(loadStored()),
    );
    if (changes === null || changes.length === 0) {
        return;
    }
    applyConfigChanges(changes);
    process.stdout.write(uiText(
        changes.length === 1 ? "config.savedOne" : "config.savedMany",
        {count: String(changes.length)},
    ));
}

if (import.meta.main) {
    await main();
}
