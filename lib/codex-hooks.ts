/**
 * @fileoverview 合并和移除用户级 Codex Hook 配置中的 ParaX 条目
 */

import {
    existsSync,
    readFileSync,
    rmSync,
} from "node:fs";
import {join, resolve} from "node:path";

import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

/**
 * Codex Hook 生命周期结果
 */
export interface CodexHooksChange {
    path: string;
    changed: boolean;
    removed: number;
    fileRemoved: boolean;
}

/**
 * Codex Hook 安装状态
 */
export interface CodexHooksInspection {
    path: string;
    owned: number;
    expected: number;
}

/**
 * Codex hooks.json 的宽松结构
 */
interface CodexHooksConfig {
    hooks?: Record<string, unknown>;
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

/**
 * 返回安装后的 Codex safety Hook 命令
 * @param runtimeRoot Codex ParaX 运行时根目录
 * @returns 带安全引号的命令
 */
function safetyHookCommand(runtimeRoot: string): string {
    return JSON.stringify(join(resolve(runtimeRoot), "hosts", "codex", "hooks", "safety-hook"));
}

/**
 * 判断命令是否属于给定 ParaX 运行时
 * @param command Hook 命令
 * @param runtimeRoots 可确认所有权的运行时根目录
 * @returns 是否属于 ParaX
 */
function isOwnedCommand(command: unknown, runtimeRoots: readonly string[]): boolean {
    if (typeof command !== "string") {
        return false;
    }
    return runtimeRoots.some((root) => command === safetyHookCommand(root));
}

/**
 * 检查对象是否只含固定字段
 * @param value 待检查对象
 * @param fields 固定字段名
 * @returns 字段是否完全一致
 */
function exactFields(
    value: Record<string, unknown>,
    fields: readonly string[],
): boolean {
    const actual = Object.keys(value).sort();
    const expected = [...fields].sort();
    return actual.length === expected.length
        && actual.every((field, index) => field === expected[index]);
}

/**
 * 检查条目是否包含当前 ParaX Hook 命令
 * @param value 待检查条目
 * @param command 当前 Hook 命令
 * @returns 是否包含当前命令
 */
function containsHookCommand(value: unknown, command: string): boolean {
    return isRecord(value)
        && Array.isArray(value.hooks)
        && value.hooks.some((hook) => (
            isRecord(hook) && hook.command === command
        ));
}

/**
 * 检查 ParaX Hook 命令的固定结构
 * @param value 待检查命令
 * @param command 当前 Hook 命令
 * @returns 是否为固定命令结构
 */
function isExpectedHookCommand(value: unknown, command: string): boolean {
    return isRecord(value)
        && exactFields(value, ["type", "command", "timeout", "statusMessage"])
        && value.type === "command"
        && value.command === command
        && value.timeout === 10
        && value.statusMessage === "Checking ParaX safety mode";
}

/**
 * 检查 ParaX Hook 事件条目的固定结构
 * @param value 待检查条目
 * @param event Hook 事件名称
 * @param matcher 预期匹配器
 * @param command 当前 Hook 命令
 * @returns 是否为固定事件条目
 */
function isExpectedHookEntry(
    value: unknown,
    event: string,
    matcher: unknown,
    command: string,
): boolean {
    if (!isRecord(value) || !Array.isArray(value.hooks) || value.hooks.length !== 1) {
        return false;
    }
    if (event === "PreToolUse") {
        if (!exactFields(value, ["matcher", "hooks"]) || value.matcher !== matcher) {
            return false;
        }
    } else if (event === "SessionEnd") {
        if (!exactFields(value, ["hooks"]) || matcher !== undefined) {
            return false;
        }
    } else {
        return false;
    }
    return isExpectedHookCommand(value.hooks[0], command);
}

/**
 * 从配置中删除指定 ParaX 运行时的 Hook 命令
 * @param config Codex Hook 配置
 * @param runtimeRoots 可确认所有权的运行时根目录
 * @returns 删除的命令数量
 */
function stripOwnedHooks(
    config: CodexHooksConfig,
    runtimeRoots: readonly string[],
): number {
    const hooks = config.hooks;
    if (!hooks) {
        return 0;
    }
    let removed = 0;
    for (const [event, rawEntries] of Object.entries(hooks)) {
        if (!Array.isArray(rawEntries)) {
            continue;
        }
        const entries: unknown[] = [];
        for (const rawEntry of rawEntries) {
            if (!isRecord(rawEntry) || !Array.isArray(rawEntry.hooks)) {
                entries.push(rawEntry);
                continue;
            }
            const commands = rawEntry.hooks.filter((rawCommand) => {
                if (!isRecord(rawCommand) || !isOwnedCommand(rawCommand.command, runtimeRoots)) {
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
 * 生成 ParaX Codex Hook 条目
 * @param runtimeRoot Codex ParaX 运行时根目录
 * @returns 按事件分组的三个 Hook 条目
 */
function paraxHookEntries(runtimeRoot: string): Record<string, unknown[]> {
    const command = safetyHookCommand(runtimeRoot);
    const hook = {
        type: "command",
        command,
        timeout: 10,
        statusMessage: "Checking ParaX safety mode",
    };
    return {
        PreToolUse: [
            {matcher: "Bash", hooks: [hook]},
            {matcher: "apply_patch", hooks: [hook]},
        ],
        SessionEnd: [{hooks: [hook]}],
    };
}

/**
 * 统计指定运行时拥有的 Hook 命令
 * @param config Codex Hook 配置
 * @param runtimeRoots 可确认所有权的运行时根目录
 * @returns Hook 命令数量
 */
function countOwnedHooks(
    config: CodexHooksConfig,
    runtimeRoots: readonly string[],
): number {
    let count = 0;
    for (const rawEntries of Object.values(config.hooks ?? {})) {
        if (!Array.isArray(rawEntries)) {
            continue;
        }
        for (const rawEntry of rawEntries) {
            if (!isRecord(rawEntry) || !Array.isArray(rawEntry.hooks)) {
                continue;
            }
            count += rawEntry.hooks.filter((rawHook) => (
                isRecord(rawHook) && isOwnedCommand(rawHook.command, runtimeRoots)
            )).length;
        }
    }
    return count;
}

/**
 * 统计当前运行时处于正确事件和匹配器下的 Hook
 * @param config Codex Hook 配置
 * @param runtimeRoot 当前 Codex ParaX 运行时根目录
 * @returns 正确安装的 Hook 条目数量
 */
function countExpectedHooks(config: CodexHooksConfig, runtimeRoot: string): number {
    let count = 0;
    const command = safetyHookCommand(runtimeRoot);
    for (const [event, expectedEntries] of Object.entries(paraxHookEntries(runtimeRoot))) {
        const actualEntries = config.hooks?.[event];
        if (!Array.isArray(actualEntries)) {
            continue;
        }
        const ownedEntries = actualEntries.filter((entry) => (
            containsHookCommand(entry, command)
        ));
        for (const [index, expectedEntry] of expectedEntries.entries()) {
            const matcher = isRecord(expectedEntry)
                ? expectedEntry.matcher
                : undefined;
            if (isExpectedHookEntry(
                ownedEntries[index],
                event,
                matcher,
                command,
            )) {
                count++;
            }
        }
    }
    return count;
}

/**
 * 检查用户级 ParaX Codex Hooks 的安装状态
 * @param runtimeRoot 当前 Codex ParaX 运行时根目录
 * @param codexHome Codex 配置根目录
 * @param legacyRuntimeRoots 可确认所有权的旧运行时根目录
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
        expected: countExpectedHooks(config, runtimeRoot),
    };
}

/**
 * 安装用户级 ParaX Codex Hooks
 * @param runtimeRoot Codex ParaX 运行时根目录
 * @param codexHome Codex 配置根目录
 * @param legacyRuntimeRoots 可迁移的旧运行时根目录
 * @returns 写入状态
 */
export function installCodexHooks(
    runtimeRoot: string,
    codexHome: string,
    legacyRuntimeRoots: readonly string[] = [],
): CodexHooksChange {
    const path = join(resolve(codexHome), "hooks.json");
    return withFileLock(path, "Codex hooks", () => {
        const before = existsSync(path) ? readFileSync(path, "utf8") : "";
        const config = readHooksConfig(path);
        const roots = [runtimeRoot, ...legacyRuntimeRoots];
        const removed = stripOwnedHooks(config, roots);
        const hooks = config.hooks ?? {};
        for (const [event, entries] of Object.entries(paraxHookEntries(runtimeRoot))) {
            const current = hooks[event];
            hooks[event] = [...(Array.isArray(current) ? current : []), ...entries];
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
 * @param runtimeRoots 可确认所有权的运行时根目录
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
            return {path, changed: false, removed: 0, fileRemoved: false};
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
