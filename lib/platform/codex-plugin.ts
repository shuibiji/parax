/**
 * @fileoverview 管理 Codex 本地市场和 ParaX 插件注册
 */

import {spawnSync} from "node:child_process";
import {homedir} from "node:os";
import {delimiter, dirname, isAbsolute, join, resolve} from "node:path";
import {hostConfigRoot} from "./skill-routing-files.ts";

// 在宿主分派前定位 WSL 路径转换工具
const wslpath = process.platform === "linux" ? Bun.which("wslpath") : null;

/**
 * 为指定宿主选用原生命令，保留子进程需要的其他搜索目录
 * @param command 宿主命令
 * @param env 子进程环境
 */
export function hostEnvironment(command: string, env = process.env): NodeJS.ProcessEnv | null {
    if (!wslpath) {
        return Bun.which(command, {PATH: env.PATH}) ? env : null;
    }
    for (const dir of (env.PATH ?? "").split(delimiter)) {
        const candidate = Bun.which(command, {PATH: dir});
        if (candidate && !/^[A-Za-z]:\\/.test(spawnSync(wslpath, ["-w", candidate], {encoding: "utf8"}).stdout ?? "")) {
            return {...env, PATH: `${dirname(candidate)}${delimiter}${env.PATH}`};
        }
    }
    return null;
}

/**
 * Codex 插件身份
 */
export interface CodexPluginIdentity {
    name: string;
    marketplace: string;
    version: string;
}

// 旧版 Codex 插件注册的本地市场
const LEGACY_CODEX_MARKETPLACE = "parax-local";

/**
 * 定位旧版 Codex 运行时目录
 * @param home 用户主目录
 */
export function legacyCodexRuntimeRoot(home = homedir()): string {
    return join(home, ".codex", "skills", "parax");
}

/**
 * 按包版本生成旧版 Codex 插件身份
 * @param version 当前包版本
 */
export function legacyCodexPluginIdentity(version: string): CodexPluginIdentity {
    return {name: "parax", marketplace: LEGACY_CODEX_MARKETPLACE, version};
}

/**
 * Codex 插件路径
 */
interface CodexPluginPaths {
    configFile: string;
    marketplaceRoot: string;
    sourceRoot: string;
}

/**
 * Codex 市场列表条目
 */
interface CodexMarketplaceRow {
    name?: unknown;
    root?: unknown;
    marketplaceSource?: {
        sourceType?: unknown;
        source?: unknown;
    };
}

/**
 * Codex 插件列表条目
 */
interface CodexPluginRow {
    pluginId?: unknown;
    name?: unknown;
    marketplaceName?: unknown;
    version?: unknown;
    installed?: unknown;
    enabled?: unknown;
    source?: {
        source?: unknown;
        path?: unknown;
    };
    marketplaceSource?: {
        sourceType?: unknown;
        source?: unknown;
    };
}

/**
 * Codex 插件卸载结果
 */
interface CodexPluginRemovalResult {
    foreignRegistration: boolean;
    marketplaceRemoved: boolean;
    pluginRemoved: boolean;
}

/**
 * Codex 命令结果
 */
interface CodexCommandResult {
    exitCode: number;
    stderr: string;
    stdout: string;
}

// Codex 插件名称和市场名称的格式约束
const PLUGIN_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
// Codex 插件版本的格式约束
const PLUGIN_VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,127}$/;

/**
 * 校验 Codex 插件身份
 * @param identity 插件身份
 */
function validateCodexPluginIdentity(identity: CodexPluginIdentity): void {
    if (!PLUGIN_NAME_PATTERN.test(identity.name)) {
        throw new Error(`invalid Codex plugin name '${identity.name}'`);
    }
    if (!PLUGIN_NAME_PATTERN.test(identity.marketplace)) {
        throw new Error(`invalid Codex marketplace name '${identity.marketplace}'`);
    }
    if (!PLUGIN_VERSION_PATTERN.test(identity.version)) {
        throw new Error(`invalid Codex plugin version '${identity.version}'`);
    }
}

/**
 * 判断路径是否为规范绝对路径
 * @param value 待判断路径
 * @returns 路径是否规范
 */
function isCanonicalAbsolutePath(value: string): boolean {
    return isAbsolute(value) && resolve(value) === value;
}

/**
 * 定位安装和升级时需要注销的旧市场目录
 * @param runtimeRoot Codex 运行时目录
 */
export function codexMarketplaceRoot(runtimeRoot: string): string {
    return join(resolve(runtimeRoot), "codex-marketplace");
}

/**
 * 返回 ParaX Codex 插件使用的全部路径
 * @param runtimeRoot Codex 持久运行时目录
 * @param identity 插件身份
 * @param env 进程环境
 * @returns 插件路径
 */
export function codexPluginPaths(
    runtimeRoot: string,
    identity: CodexPluginIdentity,
    env: NodeJS.ProcessEnv = process.env,
): CodexPluginPaths {
    validateCodexPluginIdentity(identity);
    const home = hostConfigRoot("codex", env);
    const marketplaceRoot = codexMarketplaceRoot(runtimeRoot);
    return {
        configFile: join(home, "config.toml"),
        marketplaceRoot,
        sourceRoot: join(marketplaceRoot, "plugins", identity.name),
    };
}

/**
 * 运行 Codex 插件命令
 * @param args Codex 命令参数
 * @param cwd 命令工作目录
 * @param env 进程环境
 * @returns 命令结果
 */
function runCodex(
    args: readonly string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
): CodexCommandResult {
    const result = spawnSync("codex", [...args], {
        cwd,
        env: {...env, CODEX_HOME: hostConfigRoot("codex", env)},
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 60_000,
    });
    return {
        exitCode: result.status ?? -1,
        stdout: result.stdout ?? "",
        stderr: result.stderr || result.error?.message || "",
    };
}

/**
 * 运行必须成功并返回 JSON 的 Codex 命令
 * @param args Codex 命令参数
 * @param cwd 命令工作目录
 * @param env 进程环境
 * @returns JSON 根对象
 */
function requireCodexJson(
    args: readonly string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
): Record<string, unknown> {
    const result = runCodex(args, cwd, env);
    if (result.exitCode !== 0) {
        const details = result.stderr.trim() || result.stdout.trim() || "no diagnostic output";
        throw new Error(
            `Codex plugin command failed: codex ${args.join(" ")}\n${details}\nUpdate Codex CLI and retry setup.`,
        );
    }
    const prefix = `Codex plugin command returned invalid JSON: codex ${args.join(" ")}\n`;
    let parsed: unknown;
    try {
        parsed = JSON.parse(result.stdout);
    } catch (error) {
        throw new Error(`${prefix}${(error as Error).message}`);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error(`${prefix}JSON root is not an object`);
    }
    return parsed as Record<string, unknown>;
}

/**
 * 读取 Codex 当前考虑的市场
 * @param cwd 命令工作目录
 * @param env 进程环境
 * @returns 市场条目
 */
export function listCodexMarketplaces(
    cwd: string,
    env: NodeJS.ProcessEnv = process.env,
): CodexMarketplaceRow[] {
    const parsed = requireCodexJson(
        ["plugin", "marketplace", "list", "--json"],
        cwd,
        env,
    );
    if (!Array.isArray(parsed.marketplaces)) {
        return [];
    }
    return parsed.marketplaces.filter((row): row is CodexMarketplaceRow => (
        typeof row === "object" && row !== null && !Array.isArray(row)
    ));
}

/**
 * 读取 Codex 已安装插件
 * @param cwd 命令工作目录
 * @param env 进程环境
 * @param marketplace 限定查询的市场名称，省略时查询所有市场
 * @returns 插件条目
 */
export function listInstalledCodexPlugins(
    cwd: string,
    env: NodeJS.ProcessEnv = process.env,
    marketplace?: string,
): CodexPluginRow[] {
    const args = ["plugin", "list"];
    if (marketplace !== undefined) {
        if (!PLUGIN_NAME_PATTERN.test(marketplace)) {
            throw new Error(`invalid Codex marketplace name '${marketplace}'`);
        }
        args.push("--marketplace", marketplace);
    }
    const parsed = requireCodexJson([...args, "--json"], cwd, env);
    if (!Array.isArray(parsed.installed)) {
        return [];
    }
    return parsed.installed.filter((row): row is CodexPluginRow => (
        typeof row === "object" && row !== null && !Array.isArray(row)
    ));
}

/**
 * 返回插件选择器
 * @param identity 插件身份
 * @returns 插件选择器
 */
export function codexPluginId(identity: CodexPluginIdentity): string {
    validateCodexPluginIdentity(identity);
    return `${identity.name}@${identity.marketplace}`;
}

/**
 * 判断市场条目是否指向 ParaX 市场
 * @param row 市场条目
 * @param paths ParaX 插件路径
 * @param identity 插件身份
 * @returns 是否匹配
 */
export function marketplaceMatches(
    row: CodexMarketplaceRow,
    paths: CodexPluginPaths,
    identity: CodexPluginIdentity,
): boolean {
    return row.name === identity.marketplace
        && row.marketplaceSource?.sourceType === "local"
        && typeof row.marketplaceSource.source === "string"
        && isCanonicalAbsolutePath(row.marketplaceSource.source)
        && row.marketplaceSource.source === paths.marketplaceRoot
        && typeof row.root === "string"
        && isCanonicalAbsolutePath(row.root)
        && row.root === paths.marketplaceRoot;
}

/**
 * 判断插件条目是否属于 ParaX 本地市场
 * @param row 插件条目
 * @param paths ParaX 插件路径
 * @param identity 插件身份
 * @returns 是否匹配
 */
export function pluginMatches(
    row: CodexPluginRow,
    paths: CodexPluginPaths,
    identity: CodexPluginIdentity,
): boolean {
    return row.pluginId === codexPluginId(identity)
        && row.name === identity.name
        && row.marketplaceName === identity.marketplace
        && typeof row.version === "string"
        && row.installed === true
        && typeof row.enabled === "boolean"
        && row.source?.source === "local"
        && typeof row.source.path === "string"
        && isCanonicalAbsolutePath(row.source.path)
        && row.source.path === paths.sourceRoot
        && row.marketplaceSource?.sourceType === "local"
        && typeof row.marketplaceSource.source === "string"
        && isCanonicalAbsolutePath(row.marketplaceSource.source)
        && row.marketplaceSource.source === paths.marketplaceRoot;
}

/**
 * 删除归 ParaX 所有的 Codex 插件和市场注册
 * @param runtimeRoot Codex 持久运行时目录
 * @param identity 插件身份
 * @param cwd 命令工作目录
 * @param env 进程环境
 * @returns 删除结果
 */
export function removeCodexPlugin(
    runtimeRoot: string,
    identity: CodexPluginIdentity,
    cwd: string,
    env: NodeJS.ProcessEnv = process.env,
): CodexPluginRemovalResult {
    const paths = codexPluginPaths(runtimeRoot, identity, env);
    const pluginId = codexPluginId(identity);
    const plugin = listInstalledCodexPlugins(cwd, env, identity.marketplace)
        .find((row) => row.pluginId === pluginId);
    const foreignPlugin = Boolean(plugin && !pluginMatches(plugin, paths, identity));
    let pluginRemoved = false;
    if (plugin && !foreignPlugin) {
        requireCodexJson(["plugin", "remove", pluginId, "--json"], cwd, env);
        pluginRemoved = true;
    }

    const marketplace = listCodexMarketplaces(cwd, env)
        .find((row) => row.name === identity.marketplace);
    const foreignMarketplace = Boolean(
        marketplace && !marketplaceMatches(marketplace, paths, identity),
    );
    let marketplaceRemoved = false;
    if (marketplace && !foreignMarketplace && !foreignPlugin) {
        requireCodexJson(
            ["plugin", "marketplace", "remove", identity.marketplace, "--json"],
            cwd,
            env,
        );
        marketplaceRemoved = true;
    }
    return {
        foreignRegistration: foreignPlugin || foreignMarketplace,
        marketplaceRemoved,
        pluginRemoved,
    };
}
