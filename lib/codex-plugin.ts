/**
 * @fileoverview 管理 Codex 本地市场和 ParaX 插件注册
 */

import {spawnSync} from "node:child_process";
import {
    existsSync,
    readFileSync,
    readdirSync,
} from "node:fs";
import {homedir} from "node:os";
import {join, resolve} from "node:path";

import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

/**
 * Codex 插件身份
 */
export interface CodexPluginIdentity {
    name: string;
    marketplace: string;
    version: string;
}

/**
 * Codex 插件路径
 */
export interface CodexPluginPaths {
    cacheRoot: string;
    codexHome: string;
    configFile: string;
    marketplaceRoot: string;
    sourceRoot: string;
}

/**
 * Codex 市场列表条目
 */
export interface CodexMarketplaceRow {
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
export interface CodexPluginRow {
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
 * Codex 插件同步结果
 */
export interface CodexPluginSyncResult {
    enabled: boolean;
    refreshed: boolean;
    row: CodexPluginRow;
}

/**
 * Codex 插件卸载结果
 */
export interface CodexPluginRemovalResult {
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

/**
 * 返回 Codex 配置目录
 * @param env 进程环境
 * @returns Codex 配置目录
 */
export function codexHome(env: NodeJS.ProcessEnv = process.env): string {
    return env.CODEX_HOME ?? join(homedir(), ".codex");
}

/**
 * 返回 ParaX Codex 插件使用的全部路径
 * @param runtimeRoot Codex 持久运行时根目录
 * @param identity 插件身份
 * @param env 进程环境
 * @returns 插件路径
 */
export function codexPluginPaths(
    runtimeRoot: string,
    identity: CodexPluginIdentity,
    env: NodeJS.ProcessEnv = process.env,
): CodexPluginPaths {
    const home = codexHome(env);
    const marketplaceRoot = join(runtimeRoot, "codex-marketplace");
    return {
        codexHome: home,
        configFile: join(home, "config.toml"),
        marketplaceRoot,
        sourceRoot: join(marketplaceRoot, "plugins", identity.name),
        cacheRoot: join(
            home,
            "plugins",
            "cache",
            identity.marketplace,
            identity.name,
            identity.version,
        ),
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
        env,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 60_000,
    });
    return {
        exitCode: result.status ?? -1,
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? result.error?.message ?? "",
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
    try {
        const parsed = JSON.parse(result.stdout) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("JSON root is not an object");
        }
        return parsed as Record<string, unknown>;
    } catch (error) {
        throw new Error(
            `Codex plugin command returned invalid JSON: codex ${args.join(" ")}\n${(error as Error).message}`,
        );
    }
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
 * @returns 插件条目
 */
export function listInstalledCodexPlugins(
    cwd: string,
    env: NodeJS.ProcessEnv = process.env,
): CodexPluginRow[] {
    const parsed = requireCodexJson(["plugin", "list", "--json"], cwd, env);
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
        && resolve(row.marketplaceSource.source) === resolve(paths.marketplaceRoot)
        && typeof row.root === "string"
        && resolve(row.root) === resolve(paths.marketplaceRoot);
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
        && row.installed === true
        && row.source?.source === "local"
        && typeof row.source.path === "string"
        && resolve(row.source.path) === resolve(paths.sourceRoot)
        && row.marketplaceSource?.sourceType === "local"
        && typeof row.marketplaceSource.source === "string"
        && resolve(row.marketplaceSource.source) === resolve(paths.marketplaceRoot);
}

/**
 * 检查 Codex 插件清单是否匹配插件身份
 * @param manifestFile 插件清单路径
 * @param identity 插件身份
 * @returns 清单是否匹配
 */
export function pluginManifestMatches(
    manifestFile: string,
    identity: CodexPluginIdentity,
): boolean {
    try {
        const manifest = JSON.parse(readFileSync(manifestFile, "utf8")) as Record<string, unknown>;
        return manifest.name === identity.name
            && manifest.version === identity.version
            && manifest.skills === "./skills/";
    } catch {
        return false;
    }
}

/**
 * 列出目录中的相对文件路径
 * @param root 目录根路径
 * @param current 当前递归路径
 * @returns 排序后的文件路径
 */
function filesIn(root: string, current = root): string[] {
    if (!existsSync(current)) {
        return [];
    }
    const files: string[] = [];
    for (const entry of readdirSync(current, {withFileTypes: true})) {
        const path = join(current, entry.name);
        if (entry.isDirectory()) {
            files.push(...filesIn(root, path));
        } else if (entry.isFile()) {
            files.push(path.slice(root.length + 1));
        }
    }
    return files.sort((left, right) => left.localeCompare(right));
}

/**
 * 比较插件源目录和 Codex 缓存目录
 * @param sourceRoot 插件源目录
 * @param cacheRoot 插件缓存目录
 * @returns 两个目录是否逐文件一致
 */
export function pluginTreesMatch(sourceRoot: string, cacheRoot: string): boolean {
    const sourceFiles = filesIn(sourceRoot);
    const cacheFiles = filesIn(cacheRoot);
    if (sourceFiles.length === 0 || sourceFiles.length !== cacheFiles.length) {
        return false;
    }
    for (let index = 0; index < sourceFiles.length; index++) {
        if (sourceFiles[index] !== cacheFiles[index]) {
            return false;
        }
        if (
            readFileSync(join(sourceRoot, sourceFiles[index]!)).compare(
                readFileSync(join(cacheRoot, cacheFiles[index]!)),
            ) !== 0
        ) {
            return false;
        }
    }
    return true;
}

/**
 * 精确恢复 ParaX 插件的启用状态
 * @param configFile Codex 配置文件
 * @param pluginId 插件选择器
 * @param enabled 目标启用状态
 */
export function setCodexPluginEnabled(
    configFile: string,
    pluginId: string,
    enabled: boolean,
): void {
    withFileLock(configFile, "parax codex plugin state", () => {
        const content = readFileSync(configFile, "utf8");
        const lines = content.split(/(?<=\n)/);
        const header = `[plugins.${JSON.stringify(pluginId)}]`;
        const sectionStart = lines.findIndex((line) => line.trim() === header);
        if (sectionStart === -1) {
            throw new Error(`Codex config is missing ${header}`);
        }
        let sectionEnd = lines.length;
        for (let index = sectionStart + 1; index < lines.length; index++) {
            if (/^\s*\[/.test(lines[index]!)) {
                sectionEnd = index;
                break;
            }
        }
        const enabledLine = lines.findIndex((line, index) => (
            index > sectionStart
            && index < sectionEnd
            && /^\s*enabled\s*=/.test(line)
        ));
        if (enabledLine === -1) {
            throw new Error(`Codex config ${header} is missing enabled`);
        }
        const current = lines[enabledLine]!;
        const match = current.match(
            /^(\s*enabled\s*=\s*)(?:true|false)([^\r\n]*)(\r?\n)?$/,
        );
        if (!match) {
            throw new Error(`Codex config ${header} has an invalid enabled value`);
        }
        lines[enabledLine] = (
            `${match[1]}${enabled ? "true" : "false"}${match[2]}${match[3] ?? ""}`
        );
        writeFileAtomic(configFile, lines.join(""));
    });
}

/**
 * 注册或刷新 ParaX Codex 插件
 * @param runtimeRoot Codex 持久运行时根目录
 * @param identity 插件身份
 * @param cwd 命令工作目录
 * @param env 进程环境
 * @returns 同步后的插件状态
 */
export function syncCodexPlugin(
    runtimeRoot: string,
    identity: CodexPluginIdentity,
    cwd: string,
    env: NodeJS.ProcessEnv = process.env,
): CodexPluginSyncResult {
    const paths = codexPluginPaths(runtimeRoot, identity, env);
    const marketplaceRows = listCodexMarketplaces(cwd, env);
    const sameNameMarketplace = marketplaceRows.find(
        (row) => row.name === identity.marketplace,
    );
    if (sameNameMarketplace && !marketplaceMatches(sameNameMarketplace, paths, identity)) {
        throw new Error(
            `Codex marketplace ${identity.marketplace} already points outside ParaX: ${String(sameNameMarketplace.root)}`,
        );
    }
    if (!sameNameMarketplace) {
        requireCodexJson(
            ["plugin", "marketplace", "add", paths.marketplaceRoot, "--json"],
            cwd,
            env,
        );
    }

    const pluginId = codexPluginId(identity);
    const prior = listInstalledCodexPlugins(cwd, env).find(
        (row) => row.pluginId === pluginId,
    );
    if (prior && !pluginMatches(prior, paths, identity)) {
        throw new Error(`Codex plugin ${pluginId} is installed from a foreign source`);
    }
    const priorEnabled = prior?.enabled !== false;
    const current = Boolean(
        prior
        && prior.version === identity.version
        && pluginTreesMatch(paths.sourceRoot, paths.cacheRoot),
    );
    let refreshed = false;
    if (!current) {
        requireCodexJson(["plugin", "add", pluginId, "--json"], cwd, env);
        refreshed = true;
        if (prior && !priorEnabled) {
            setCodexPluginEnabled(paths.configFile, pluginId, false);
        }
    }

    const row = listInstalledCodexPlugins(cwd, env).find(
        (entry) => entry.pluginId === pluginId,
    );
    if (
        !row
        || !pluginMatches(row, paths, identity)
        || row.version !== identity.version
        || !pluginTreesMatch(paths.sourceRoot, paths.cacheRoot)
    ) {
        throw new Error(`Codex plugin ${pluginId} did not reach version ${identity.version}`);
    }
    return {enabled: row.enabled === true, refreshed, row};
}

/**
 * 删除归 ParaX 所有的 Codex 插件和市场注册
 * @param runtimeRoot Codex 持久运行时根目录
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
    const plugin = listInstalledCodexPlugins(cwd, env).find((row) => row.pluginId === pluginId);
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
