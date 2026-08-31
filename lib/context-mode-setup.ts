/**
 * @fileoverview 检查并安装宿主原生的 Context Mode 插件
 */

import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, readFileSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, join} from "node:path";

import {withFileLock, withFileLockAsync, writeFileAtomic} from "./file-transaction.ts";
import {runSetupCommand, setupCommandError} from "./setup-command.ts";

// Context Mode 官方市场和插件标识
export const CONTEXT_MODE_MARKETPLACE_SOURCE = "mksglu/context-mode";
export const CONTEXT_MODE_PLUGIN_ID = "context-mode@context-mode";

// 完整宿主安装事务的等待上限
const CONTEXT_MODE_SETUP_LOCK_TIMEOUT_MS = 15 * 60_000;

// Context Mode 支持的 ParaX 宿主
export type ContextModeHost = "claude" | "codex";

/**
 * Context Mode 运行时状态
 */
export interface ContextModeRuntimeStatus {
    available: boolean;
    command: "bun" | "node" | "";
    version: string;
    error: string;
}

/**
 * Context Mode 宿主注册状态
 */
export interface ContextModeHostStatus {
    installed: boolean;
    enabled: boolean;
    version: string;
    error: string;
}

/**
 * Context Mode 宿主启用结果
 */
export interface ContextModeHostEnableResult extends ContextModeHostStatus {
    ok: boolean;
    alreadyInstalled: boolean;
    ownedByParax: boolean;
}

/**
 * Context Mode 所有权标记
 */
interface ContextModeOwnership {
    schemaVersion: 1;
    package: "context-mode";
    managedHosts: ContextModeHost[];
}

/**
 * 生成 Context Mode 所有权标记路径
 * @param env 命令环境
 * @returns 所有权标记路径
 */
export function contextModeOwnershipPath(
    env: NodeJS.ProcessEnv = process.env,
): string {
    const home = env.HOME ?? homedir();
    const stateRoot = env.PARAX_STATE_ROOT ?? join(home, ".parax");
    return join(stateRoot, "context-mode-setup.json");
}

/**
 * 生成宿主 Context Mode 安装事务的锁定目标
 * @param host 宿主名称
 * @param env 命令环境
 * @returns 宿主配置目录中的锁定目标
 */
function contextModeSetupLockPath(
    host: ContextModeHost,
    env: NodeJS.ProcessEnv,
): string {
    const home = env.HOME ?? homedir();
    const hostRoot = host === "claude"
        ? env.CLAUDE_CONFIG_DIR ?? join(home, ".claude")
        : env.CODEX_HOME ?? join(home, ".codex");
    return join(hostRoot, ".parax-context-mode-setup");
}

/**
 * 读取有效的 Context Mode 所有权标记
 * @param env 命令环境
 * @returns 已由 ParaX 安装的宿主集合
 */
function readContextModeOwnership(
    env: NodeJS.ProcessEnv,
): Set<ContextModeHost> {
    const path = contextModeOwnershipPath(env);
    if (!existsSync(path)) {
        return new Set();
    }
    const value = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error(`invalid Context Mode ownership marker ${path}`);
    }
    const parsed = value as Record<string, unknown>;
    const keys = Object.keys(parsed).sort();
    const expected = ["schemaVersion", "package", "managedHosts"].sort();
    const managedHosts = parsed.managedHosts;
    if (
        keys.length !== expected.length
        || !expected.every((key, index) => keys[index] === key)
        || parsed.schemaVersion !== 1
        || parsed.package !== "context-mode"
        || !Array.isArray(managedHosts)
        || !managedHosts.every((host) => host === "claude" || host === "codex")
        || new Set(managedHosts).size !== managedHosts.length
        || managedHosts.some((host, index) => (
            index > 0
            && (managedHosts[index - 1] as string).localeCompare(host as string) >= 0
        ))
    ) {
        throw new Error(`invalid Context Mode ownership marker ${path}`);
    }
    return new Set(managedHosts as ContextModeHost[]);
}

/**
 * 记录由 ParaX 新安装的 Context Mode 宿主
 * @param host 宿主名称
 * @param env 命令环境
 */
function recordContextModeOwnership(
    host: ContextModeHost,
    env: NodeJS.ProcessEnv,
): void {
    const path = contextModeOwnershipPath(env);
    withFileLock(path, "Context Mode ownership", () => {
        const managedHosts = readContextModeOwnership(env);
        managedHosts.add(host);
        const marker: ContextModeOwnership = {
            schemaVersion: 1,
            package: "context-mode",
            managedHosts: [...managedHosts].sort(),
        };
        mkdirSync(dirname(path), {recursive: true});
        writeFileAtomic(path, `${JSON.stringify(marker, null, 2)}\n`);
    });
}

/**
 * 执行只读宿主探测命令
 * @param command 命令名称
 * @param args 命令参数
 * @param cwd 工作目录
 * @param env 命令环境
 * @returns 退出状态和输出
 */
function probeCommand(
    command: string,
    args: readonly string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
): {ok: boolean; stdout: string; error: string} {
    const result = spawnSync(command, [...args], {
        cwd,
        env,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 20_000,
    });
    return {
        ok: result.status === 0,
        stdout: result.stdout ?? "",
        error: result.stderr?.trim()
            || result.error?.message
            || (result.status === 0 ? "" : `${command} exited ${result.status ?? "unknown"}`),
    };
}

/**
 * 解析命令版本的主次版本号
 * @param value 版本输出
 * @returns 主次版本号或空值
 */
function majorMinorVersion(value: string): [number, number] | null {
    const match = value.trim().match(/^v?(\d+)\.(\d+)/);
    if (!match) {
        return null;
    }
    return [Number(match[1]), Number(match[2])];
}

/**
 * 判断 Node 版本是否满足 Context Mode 要求
 * @param value Node 版本输出
 * @returns 是否至少为 22.5
 */
function supportsContextModeNode(value: string): boolean {
    const version = majorMinorVersion(value);
    return version !== null
        && (version[0] > 22 || (version[0] === 22 && version[1] >= 5));
}

/**
 * 检查宿主运行 Context Mode 所需的 JavaScript 运行时
 * @param host 宿主名称
 * @param cwd 工作目录
 * @param env 命令环境
 * @returns 可用运行时或错误说明
 */
export function probeContextModeRuntime(
    host: ContextModeHost,
    cwd: string,
    env: NodeJS.ProcessEnv = process.env,
): ContextModeRuntimeStatus {
    const node = probeCommand("node", ["--version"], cwd, env);
    if (node.ok && supportsContextModeNode(node.stdout)) {
        return {
            available: true,
            command: "node",
            version: node.stdout.trim(),
            error: "",
        };
    }
    if (host === "claude") {
        const bun = probeCommand("bun", ["--version"], cwd, env);
        if (bun.ok) {
            return {
                available: true,
                command: "bun",
                version: bun.stdout.trim(),
                error: "",
            };
        }
    }
    return {
        available: false,
        command: "",
        version: "",
        error: host === "codex"
            ? "Context Mode for Codex requires Node.js 22.5 or newer on PATH"
            : "Context Mode requires Node.js 22.5 or newer, or Bun, on PATH",
    };
}

/**
 * 从 Claude 插件列表读取 Context Mode 状态
 * @param value 插件列表 JSON
 * @returns 注册状态
 */
function parseClaudePluginList(value: string): ContextModeHostStatus {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) {
        throw new Error("Claude plugin list returned an unexpected JSON shape");
    }
    const plugin = parsed.find((entry) => (
        entry
        && typeof entry === "object"
        && (entry as {id?: unknown}).id === CONTEXT_MODE_PLUGIN_ID
    )) as {version?: unknown; enabled?: unknown} | undefined;
    return {
        installed: plugin !== undefined,
        enabled: plugin?.enabled !== false,
        version: typeof plugin?.version === "string" ? plugin.version : "",
        error: "",
    };
}

/**
 * 从 Codex 插件列表读取 Context Mode 状态
 * @param value 插件列表 JSON
 * @returns 注册状态
 */
function parseCodexPluginList(value: string): ContextModeHostStatus {
    const parsed = JSON.parse(value) as {installed?: unknown};
    if (!Array.isArray(parsed.installed)) {
        throw new Error("Codex plugin list returned an unexpected JSON shape");
    }
    const plugin = parsed.installed.find((entry) => (
        entry
        && typeof entry === "object"
        && (
            (entry as {pluginId?: unknown}).pluginId === CONTEXT_MODE_PLUGIN_ID
            || (entry as {name?: unknown}).name === "context-mode"
        )
    )) as {version?: unknown; enabled?: unknown} | undefined;
    return {
        installed: plugin !== undefined,
        enabled: plugin?.enabled !== false,
        version: typeof plugin?.version === "string" ? plugin.version : "",
        error: "",
    };
}

/**
 * 检查 Context Mode 是否已在指定宿主注册
 * @param host 宿主名称
 * @param cwd 工作目录
 * @param env 命令环境
 * @returns 插件注册和启用状态
 */
export function probeContextModeHost(
    host: ContextModeHost,
    cwd: string,
    env: NodeJS.ProcessEnv = process.env,
): ContextModeHostStatus {
    const result = probeCommand(host, ["plugin", "list", "--json"], cwd, env);
    if (!result.ok) {
        return {installed: false, enabled: false, version: "", error: result.error};
    }
    try {
        return host === "claude"
            ? parseClaudePluginList(result.stdout)
            : parseCodexPluginList(result.stdout);
    } catch (error) {
        return {
            installed: false,
            enabled: false,
            version: "",
            error: (error as Error).message,
        };
    }
}

/**
 * 判断宿主是否已有 Context Mode 市场
 * @param host 宿主名称
 * @param value 市场列表 JSON
 * @returns 是否已有官方市场
 */
function hasContextModeMarketplace(host: ContextModeHost, value: string): boolean {
    const parsed = JSON.parse(value) as unknown;
    if (host === "claude") {
        if (!Array.isArray(parsed)) {
            throw new Error("Claude marketplace list returned an unexpected JSON shape");
        }
        return parsed.some((entry) => (
            entry
            && typeof entry === "object"
            && (
                (entry as {name?: unknown}).name === "context-mode"
                || (entry as {repo?: unknown}).repo === CONTEXT_MODE_MARKETPLACE_SOURCE
            )
        ));
    }
    const marketplaces = (parsed as {marketplaces?: unknown}).marketplaces;
    if (!Array.isArray(marketplaces)) {
        throw new Error("Codex marketplace list returned an unexpected JSON shape");
    }
    return marketplaces.some((entry) => (
        entry
        && typeof entry === "object"
        && (
            (entry as {name?: unknown}).name === "context-mode"
            || (
                (entry as {marketplaceSource?: {source?: unknown}})
                    .marketplaceSource?.source === CONTEXT_MODE_MARKETPLACE_SOURCE
            )
        )
    ));
}

/**
 * 生成失败的 Context Mode 启用结果
 * @param error 错误说明
 * @param alreadyInstalled 是否在本次操作前已安装
 * @param ownedByParax 是否由 ParaX 安装
 * @param installed 失败时探测到的安装状态
 * @returns 失败结果
 */
function failedResult(
    error: string,
    alreadyInstalled: boolean,
    ownedByParax: boolean,
    installed = alreadyInstalled,
): ContextModeHostEnableResult {
    return {
        ok: false,
        installed,
        enabled: false,
        version: "",
        error,
        alreadyInstalled,
        ownedByParax,
    };
}

/**
 * 为指定宿主安装并校验 Context Mode
 * @param host 宿主名称
 * @param cwd 工作目录
 * @param env 命令环境
 * @returns 安装注册和所有权结果
 */
async function enableContextModeHostUnlocked(
    host: ContextModeHost,
    cwd: string,
    env: NodeJS.ProcessEnv,
): Promise<ContextModeHostEnableResult> {
    const runtime = probeContextModeRuntime(host, cwd, env);
    if (!runtime.available) {
        return failedResult(runtime.error, false, false);
    }

    const ownership = readContextModeOwnership(env);
    let ownedByParax = ownership.has(host);
    const initial = probeContextModeHost(host, cwd, env);
    if (initial.error) {
        return failedResult(initial.error, false, ownedByParax);
    }
    const alreadyInstalled = initial.installed;
    if (!alreadyInstalled) {
        const marketplaces = probeCommand(
            host,
            ["plugin", "marketplace", "list", "--json"],
            cwd,
            env,
        );
        if (!marketplaces.ok) {
            return failedResult(marketplaces.error, false, false);
        }
        let marketplaceExists = false;
        try {
            marketplaceExists = hasContextModeMarketplace(host, marketplaces.stdout);
        } catch (error) {
            return failedResult((error as Error).message, false, false);
        }
        if (!marketplaceExists) {
            const addMarketplace = await runSetupCommand(
                host,
                host === "claude"
                    ? ["plugin", "marketplace", "add", "--scope", "user", CONTEXT_MODE_MARKETPLACE_SOURCE]
                    : ["plugin", "marketplace", "add", CONTEXT_MODE_MARKETPLACE_SOURCE, "--json"],
                {cwd, env, timeoutMs: 120_000},
            );
            if (!addMarketplace.ok) {
                return failedResult(setupCommandError(addMarketplace), false, false);
            }
        }
        const install = await runSetupCommand(
            host,
            host === "claude"
                ? ["plugin", "install", "--scope", "user", "--yes", CONTEXT_MODE_PLUGIN_ID]
                : ["plugin", "add", CONTEXT_MODE_PLUGIN_ID, "--json"],
            {cwd, env, timeoutMs: 300_000},
        );
        if (!install.ok) {
            return failedResult(setupCommandError(install), false, false);
        }
        const registered = probeContextModeHost(host, cwd, env);
        if (registered.error) {
            return failedResult(registered.error, false, false);
        }
        if (!registered.installed || !registered.enabled) {
            return failedResult(
                `Context Mode is not registered after installation for ${host}`,
                false,
                false,
                registered.installed,
            );
        }
        recordContextModeOwnership(host, env);
        ownedByParax = true;
    }

    if (host === "codex") {
        for (const feature of ["hooks", "plugin_hooks"]) {
            const enabled = await runSetupCommand(
                "codex",
                ["features", "enable", feature],
                {cwd, env, timeoutMs: 120_000},
            );
            if (!enabled.ok) {
                return failedResult(
                    `Could not enable Codex feature ${feature}: ${setupCommandError(enabled)}`,
                    alreadyInstalled,
                    ownedByParax,
                    true,
                );
            }
        }
    }

    const verified = probeContextModeHost(host, cwd, env);
    if (verified.error) {
        return failedResult(verified.error, alreadyInstalled, ownedByParax);
    }
    if (!verified.installed || !verified.enabled) {
        return failedResult(
            `Context Mode is not registered after installation for ${host}`,
            alreadyInstalled,
            ownedByParax,
            verified.installed,
        );
    }
    return {
        ok: true,
        ...verified,
        alreadyInstalled,
        ownedByParax,
    };
}

/**
 * 串行安装并校验指定宿主的 Context Mode
 * @param host 宿主名称
 * @param cwd 工作目录
 * @param env 命令环境
 * @returns 安装注册和所有权结果
 */
export async function enableContextModeHost(
    host: ContextModeHost,
    cwd: string,
    env: NodeJS.ProcessEnv = process.env,
): Promise<ContextModeHostEnableResult> {
    return withFileLockAsync(
        contextModeSetupLockPath(host, env),
        "Context Mode setup",
        () => enableContextModeHostUnlocked(host, cwd, env),
        CONTEXT_MODE_SETUP_LOCK_TIMEOUT_MS,
    );
}
