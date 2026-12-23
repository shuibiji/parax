/**
 * @fileoverview 识别 Codex 技能链接并维护用户级 ParaX Hook 登记
 */

import {
    existsSync,
    lstatSync,
    readlinkSync,
    readFileSync,
    rmSync,
} from "node:fs";
import {dirname, join, resolve, sep, win32} from "node:path";
import {isDeepStrictEqual} from "node:util";

import {readParaxPackageName} from "./ownership.ts";
import {withFileLock, writeFileAtomic} from "../atomic-file.ts";

/**
 * 判断技能链接是否指向自管 Codex 运行时或旧版 ParaX 包
 * @param path 技能发现目录中的入口
 * @param canonical 已确认归属的技能目录，未安装时为空
 */
export function isOwnedCodexSkill(path: string, canonical: string | null): boolean {
    try {
        if (!lstatSync(path).isSymbolicLink()) {
            return false;
        }
        const source = resolve(dirname(path), readlinkSync(path));
        if (canonical && (source === canonical || source.startsWith(`${canonical}${sep}`))) {
            return true;
        }
        const match = source.match(/^(.*)[/\\]\.agents[/\\]skills[/\\]parax-[^/\\]+$/);
        return Boolean(match && readParaxPackageName(match[1]!) !== null);
    } catch {
        return false;
    }
}

/**
 * Codex Hook 生命周期结果
 */
interface CodexHooksChange {
    path: string;
    changed: boolean;
    removed: number;
    fileRemoved: boolean;
}

/**
 * Codex Hook 安装状态
 */
interface CodexHooksInspection {
    path: string;
    owned: number;
    expected: number;
    total: number;
}

/**
 * Codex hooks.json 的宽松结构
 */
interface CodexHooksConfig {
    hooks?: Record<string, unknown[]>;
    [key: string]: unknown;
}

/**
 * 判断值是否为普通对象
 * @param value 待检查值
 * @returns 是否为普通对象
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 读取并校验 Codex Hook 配置
 * @param path hooks.json 路径
 * @returns 可安全合并的配置对象
 */
function readHooksConfig(path: string): CodexHooksConfig {
    if (!existsSync(path)) {
        return {};
    }
    let value: unknown;
    try {
        value = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
        throw new Error(`invalid Codex hooks file ${path}: ${(error as Error).message}`);
    }
    if (!isRecord(value)) {
        throw new Error(`invalid Codex hooks file ${path}: expected an object`);
    }
    if (value.hooks !== undefined && !isRecord(value.hooks)) {
        throw new Error(`invalid Codex hooks file ${path}: hooks must be an object`);
    }
    for (const [event, entries] of Object.entries(value.hooks ?? {})) {
        if (!Array.isArray(entries)) {
            throw new Error(`invalid Codex hooks file ${path}: ${event} must be an array`);
        }
    }
    return value as CodexHooksConfig;
}

// 原生注册和旧版命令清理共用的入口名
const CODEX_HOOKS = {safety: "safety-hook", question: "question-fallback-hook", recovery: "recovery-hook"};

/**
 * 按原生事件生成 ParaX 的命令和匹配条件
 * @param runtimeRoot Codex ParaX 运行时目录
 * @param platform 运行平台
 */
function paraxHookEntries(runtimeRoot: string, platform = process.platform) {
    /**
     * 生成单条命令配置
     * @param name 可执行入口名
     * @param statusMessage 宿主显示的运行提示
     */
    function entry(name: string, statusMessage: string) {
        const path = platform === "win32"
            ? win32.resolve(runtimeRoot, "hooks/codex", `${name}.cmd`).replaceAll("\\", "/")
            : join(resolve(runtimeRoot), "hooks/codex", name);
        const command = JSON.stringify(path);
        return {hooks: [{type: "command", command, timeout: 10, statusMessage}]};
    }

    const safety = entry(CODEX_HOOKS.safety, "Checking ParaX safety mode");
    const question = entry(CODEX_HOOKS.question, "Checking ParaX answers");
    const recovery = entry(CODEX_HOOKS.recovery, "Tracking ParaX API failures");
    return {
        PreToolUse: [{matcher: "Bash|apply_patch", ...safety}],
        PostToolUse: [{matcher: "request_user_input", ...question}],
        UserPromptSubmit: [recovery],
        PreModelRequest: [recovery],
        PostModelRequest: [recovery],
        Stop: [recovery],
        Interrupt: [recovery],
        SessionEnd: [safety, recovery],
    };
}

/**
 * 从登记表取出当前和旧运行时拥有的命令
 * @param runtimeRoots 可确认所有权的运行时目录
 * @param platform 运行平台
 */
function ownedCommands(runtimeRoots: readonly string[], platform = process.platform): Set<string> {
    const commands = new Set<string>();
    for (const root of runtimeRoots) {
        const groups = Object.values(paraxHookEntries(root, platform)).flat();
        for (const {hooks} of groups) {
            commands.add(hooks[0]!.command);
        }
        for (const name of Object.values(CODEX_HOOKS)) {
            const path = platform === "win32" ? win32.resolve : resolve;
            commands.add(JSON.stringify(path(root, "hosts/codex/hooks", name)));
            if (platform === "win32") {
                commands.add(JSON.stringify(path(root, "hooks/codex", name)));
            }
        }
    }
    return commands;
}

/**
 * 从配置中删除指定 ParaX 运行时的 Hook 命令
 * @param config Codex Hook 配置
 * @param runtimeRoots 可确认所有权的运行时目录
 * @param platform 运行平台
 * @returns 删除的命令数量
 */
function stripOwnedHooks(
    config: CodexHooksConfig,
    runtimeRoots: readonly string[],
    platform = process.platform,
): number {
    const hooks = config.hooks;
    if (!hooks) {
        return 0;
    }
    const owned = ownedCommands(runtimeRoots, platform);
    let removed = 0;
    for (const [event, rawEntries] of Object.entries(hooks)) {
        if (!rawEntries.length) {
            continue;
        }
        const entries: unknown[] = [];
        for (const rawEntry of rawEntries) {
            if (!isRecord(rawEntry) || !Array.isArray(rawEntry.hooks) || !rawEntry.hooks.length) {
                entries.push(rawEntry);
                continue;
            }
            const commands = rawEntry.hooks.filter((rawCommand) => {
                if (!isRecord(rawCommand) || typeof rawCommand.command !== "string" || !owned.has(rawCommand.command)) {
                    return true;
                }
                removed++;
                return false;
            });
            if (commands.length > 0) {
                entries.push({...rawEntry, hooks: commands});
            }
        }
        if (entries.length > 0) {
            hooks[event] = entries;
        } else {
            delete hooks[event];
        }
    }
    if (Object.keys(hooks).length === 0) {
        delete config.hooks;
    }
    return removed;
}

/**
 * 统计指定运行时拥有的 Hook 命令
 * @param config Codex Hook 配置
 * @param runtimeRoots 可确认所有权的运行时目录
 * @returns Hook 命令数量
 */
function countOwnedHooks(
    config: CodexHooksConfig,
    runtimeRoots: readonly string[],
): number {
    const owned = ownedCommands(runtimeRoots);
    let count = 0;
    for (const rawEntries of Object.values(config.hooks ?? {})) {
        for (const rawEntry of rawEntries) {
            if (!isRecord(rawEntry) || !Array.isArray(rawEntry.hooks)) {
                continue;
            }
            count += rawEntry.hooks.filter((rawHook) => (
                isRecord(rawHook) && typeof rawHook.command === "string" && owned.has(rawHook.command)
            )).length;
        }
    }
    return count;
}

/**
 * 统计事件、匹配条件和命令都符合登记表的条目
 * @param config Codex Hook 配置
 * @param runtimeRoot 当前 Codex ParaX 运行时目录
 */
function countExpectedHooks(config: CodexHooksConfig, runtimeRoot: string) {
    let expected = 0;
    let total = 0;
    for (const [event, entries] of Object.entries(paraxHookEntries(runtimeRoot))) {
        const actual = config.hooks?.[event] ?? [];
        total += entries.length;
        expected += entries.filter((entry) => actual.some((item) => isDeepStrictEqual(item, entry))).length;
    }
    return {expected, total};
}

/**
 * 检查用户级 ParaX Codex Hooks 的安装状态
 * @param runtimeRoot 当前 Codex ParaX 运行时目录
 * @param codexHome Codex 配置根目录
 * @param legacyRuntimeRoots 可确认所有权的旧运行时目录
 * @returns Hook 安装状态
 */
export function inspectCodexHooks(
    runtimeRoot: string,
    codexHome: string,
    legacyRuntimeRoots: readonly string[] = [],
): CodexHooksInspection {
    const path = join(resolve(codexHome), "hooks.json");
    const config = readHooksConfig(path);
    return {
        path,
        owned: countOwnedHooks(config, [runtimeRoot, ...legacyRuntimeRoots]),
        ...countExpectedHooks(config, runtimeRoot),
    };
}

/**
 * 安装用户级 ParaX Codex Hooks
 * @param runtimeRoot 当前 Codex ParaX 运行时目录
 * @param codexHome Codex 配置根目录
 * @param legacyRuntimeRoots 可迁移的旧运行时目录
 * @param platform 运行平台
 * @returns 写入状态
 */
export function installCodexHooks(
    runtimeRoot: string,
    codexHome: string,
    legacyRuntimeRoots: readonly string[] = [],
    platform = process.platform,
): CodexHooksChange {
    const path = join(resolve(codexHome), "hooks.json");
    return withFileLock(path, "Codex hooks", () => {
        const before = existsSync(path) ? readFileSync(path, "utf8") : "";
        const config = readHooksConfig(path);
        const roots = [runtimeRoot, ...legacyRuntimeRoots];
        const removed = stripOwnedHooks(config, roots, platform);
        const hooks = config.hooks ?? {};
        for (const [event, entries] of Object.entries(paraxHookEntries(runtimeRoot, platform))) {
            hooks[event] = [...(hooks[event] ?? []), ...entries];
        }
        config.hooks = hooks;
        const content = `${JSON.stringify(config, null, 2)}\n`;
        if (content !== before) {
            writeFileAtomic(path, content);
        }
        return {
            path,
            changed: content !== before,
            removed,
            fileRemoved: false,
        };
    });
}

/**
 * 移除用户级 ParaX Codex Hooks
 * @param runtimeRoots 可确认所有权的运行时目录
 * @param codexHome Codex 配置根目录
 * @returns 删除状态
 */
export function removeCodexHooks(
    runtimeRoots: readonly string[],
    codexHome: string,
): CodexHooksChange {
    const path = join(resolve(codexHome), "hooks.json");
    return withFileLock(path, "Codex hooks", () => {
        if (!existsSync(path)) {
            return {path, changed: false, removed: 0, fileRemoved: false};
        }
        const before = readFileSync(path, "utf8");
        const config = readHooksConfig(path);
        const removed = stripOwnedHooks(config, runtimeRoots);
        if (removed === 0) {
            return {path, changed: false, removed, fileRemoved: false};
        }
        if (Object.keys(config).length === 0) {
            rmSync(path, {force: true});
            return {path, changed: true, removed, fileRemoved: true};
        }
        const content = `${JSON.stringify(config, null, 2)}\n`;
        if (content !== before) {
            writeFileAtomic(path, content);
        }
        return {path, changed: content !== before, removed, fileRemoved: false};
    });
}
