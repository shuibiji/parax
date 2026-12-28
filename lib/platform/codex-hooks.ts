/**
 * @fileoverview 识别 Codex 技能链接并维护用户级 ParaX Hook 登记
 */

import {
    existsSync,
    readFileSync,
    rmSync,
} from "node:fs";
import {join, resolve, sep, win32} from "node:path";
import {isDeepStrictEqual} from "node:util";

import {linkedSource} from "./host-install.ts";
import {withFileLock, writeFileAtomic} from "../file-write.ts";

/**
 * 判断技能链接是否指向自管 Codex 运行时
 * @param path 技能发现目录中的入口
 * @param canonical 已确认归属的技能目录，未安装时为空
 */
export function isOwnedCodexSkill(path: string, canonical: string | null): boolean {
    const source = linkedSource(path);
    return canonical !== null && source !== null && (source === canonical || source.startsWith(`${canonical}${sep}`));
}

/**
 * Codex Hook 生命周期结果
 */
interface CodexHooksChange {
    path: string;
    changed: boolean;
}

/**
 * Codex Hook 安装状态
 */
interface CodexHooksInspection {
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
function readHooksConfig(path: string) {
    if (!existsSync(path)) {
        return {before: "", config: {} as CodexHooksConfig};
    }
    let value: unknown;
    let before: string;
    try {
        before = readFileSync(path, "utf8");
        value = JSON.parse(before);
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
    return {before, config: value as CodexHooksConfig};
}

// 原生 Hook 入口名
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
 * 从登记表取出当前运行时拥有的命令
 * @param runtimeRoot 可确认所有权的运行时目录
 * @param platform 运行平台
 */
function ownedCommands(runtimeRoot: string, platform = process.platform): Set<string> {
    const groups = Object.values(paraxHookEntries(runtimeRoot, platform)).flat();
    return new Set(groups.map(group => group.hooks[0]!.command));
}

/**
 * 从配置中删除指定 ParaX 运行时的 Hook 命令
 * @param config Codex Hook 配置
 * @param runtimeRoot 可确认所有权的运行时目录
 * @param platform 运行平台
 * @returns 删除的命令数量
 */
function stripOwnedHooks(
    config: CodexHooksConfig,
    runtimeRoot: string,
    platform = process.platform,
): number {
    const hooks = config.hooks;
    if (!hooks) {
        return 0;
    }
    const owned = ownedCommands(runtimeRoot, platform);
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
 * @param runtimeRoot 可确认所有权的运行时目录
 * @returns Hook 命令数量
 */
function countOwnedHooks(
    config: CodexHooksConfig,
    runtimeRoot: string,
): number {
    const owned = ownedCommands(runtimeRoot);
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
 * @returns Hook 安装状态
 */
export function inspectCodexHooks(
    runtimeRoot: string,
    codexHome: string,
): CodexHooksInspection {
    const path = join(resolve(codexHome), "hooks.json");
    const {config} = readHooksConfig(path);
    return {
        owned: countOwnedHooks(config, runtimeRoot),
        ...countExpectedHooks(config, runtimeRoot),
    };
}

/**
 * 安装用户级 ParaX Codex Hooks
 * @param runtimeRoot 当前 Codex ParaX 运行时目录
 * @param codexHome Codex 配置根目录
 * @param platform 运行平台
 * @returns 写入状态
 */
export function installCodexHooks(
    runtimeRoot: string,
    codexHome: string,
    platform = process.platform,
): CodexHooksChange {
    const path = join(resolve(codexHome), "hooks.json");
    return withFileLock(path, "Codex hooks", () => {
        const {before, config} = readHooksConfig(path);
        stripOwnedHooks(config, runtimeRoot, platform);
        const hooks = config.hooks ?? {};
        for (const [event, entries] of Object.entries(paraxHookEntries(runtimeRoot, platform))) {
            hooks[event] = [...(hooks[event] ?? []), ...entries];
        }
        config.hooks = hooks;
        const content = `${JSON.stringify(config, null, 2)}\n`;
        if (content !== before) {
            writeFileAtomic(path, content);
        }
        return {path, changed: content !== before};
    });
}

/**
 * 移除用户级 ParaX Codex Hooks
 * @param runtimeRoot 可确认所有权的运行时目录
 * @param codexHome Codex 配置根目录
 * @returns 删除状态
 */
export function removeCodexHooks(
    runtimeRoot: string,
    codexHome: string,
): {removed: number} {
    const path = join(resolve(codexHome), "hooks.json");
    if (!existsSync(path)) {
        return {removed: 0};
    }
    return withFileLock(path, "Codex hooks", () => {
        const {config} = readHooksConfig(path);
        const removed = stripOwnedHooks(config, runtimeRoot);
        if (removed > 0) {
            if (Object.keys(config).length === 0) {
                rmSync(path, {force: true});
            } else {
                writeFileAtomic(path, `${JSON.stringify(config, null, 2)}\n`);
            }
        }
        return {removed};
    });
}
