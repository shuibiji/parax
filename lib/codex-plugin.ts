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
import {isAbsolute, join, resolve} from "node:path";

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

// Codex 插件名称和市场名称的格式约束
const PLUGIN_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
// Codex 插件选择器的格式约束
const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}@[a-z0-9][a-z0-9._-]{0,63}$/;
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
 * 返回 Codex 配置目录
 * @param env 进程环境
 * @returns Codex 配置目录
 */
export function codexHome(env: NodeJS.ProcessEnv = process.env): string {
    return resolve(env.CODEX_HOME ?? join(homedir(), ".codex"));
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
    validateCodexPluginIdentity(identity);
    const home = codexHome(env);
    const canonicalRuntimeRoot = resolve(runtimeRoot);
    const marketplaceRoot = join(canonicalRuntimeRoot, "codex-marketplace");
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

// TOML 多行字符串分隔符
const TOML_MULTILINE_DELIMITERS = ["\"\"\"", "'''"] as const;
type TomlMultilineDelimiter = (typeof TOML_MULTILINE_DELIMITERS)[number];

/**
 * 查找 TOML 多行字符串的未转义结束位置
 * @param line 当前物理行
 * @param delimiter 多行字符串分隔符
 * @param start 搜索起点
 * @returns 结束位置，不存在时返回负一
 */
function findTomlMultilineEnd(
    line: string,
    delimiter: TomlMultilineDelimiter,
    start: number,
): number {
    let index = line.indexOf(delimiter, start);
    while (index >= 0 && delimiter === "\"\"\"") {
        let backslashes = 0;
        for (let cursor = index - 1; cursor >= 0 && line[cursor] === "\\"; cursor--) {
            backslashes++;
        }
        if (backslashes % 2 === 0) {
            return index;
        }
        index = line.indexOf(delimiter, index + delimiter.length);
    }
    return index;
}

/**
 * 推进一行 TOML 的多行字符串状态
 * @param line 当前物理行
 * @param current 当前多行字符串分隔符
 * @returns 下一行开始前的分隔符状态
 */
function nextTomlMultilineDelimiter(
    line: string,
    current: TomlMultilineDelimiter | null,
): TomlMultilineDelimiter | null {
    if (current) {
        return findTomlMultilineEnd(line, current, 0) >= 0 ? null : current;
    }

    let quote: "single" | "double" | null = null;
    let escaped = false;
    for (let index = 0; index < line.length; index++) {
        const character = line[index]!;
        if (quote === "double") {
            if (escaped) {
                escaped = false;
            } else if (character === "\\") {
                escaped = true;
            } else if (character === "\"") {
                quote = null;
            }
            continue;
        }
        if (quote === "single") {
            if (character === "'") {
                quote = null;
            }
            continue;
        }
        if (character === "#") {
            break;
        }
        const delimiter = TOML_MULTILINE_DELIMITERS.find((candidate) =>
            line.startsWith(candidate, index)
        );
        if (delimiter) {
            const end = findTomlMultilineEnd(line, delimiter, index + delimiter.length);
            if (end < 0) {
                return delimiter;
            }
            index = end + delimiter.length - 1;
        } else if (character === "\"") {
            quote = "double";
        } else if (character === "'") {
            quote = "single";
        }
    }
    return null;
}

/**
 * 标记 TOML 多行字符串之外的物理行
 * @param lines 保留换行符的物理行
 * @returns 可参与节点解析的行
 */
function activeTomlLines(lines: string[]): boolean[] {
    const active = new Array<boolean>(lines.length).fill(true);
    let multiline: TomlMultilineDelimiter | null = null;
    for (let index = 0; index < lines.length; index++) {
        active[index] = multiline === null;
        multiline = nextTomlMultilineDelimiter(lines[index]!, multiline);
    }
    return active;
}

/**
 * 判断物理行是否为 TOML 表头
 * @param line 物理行
 * @returns 是否为表头
 */
function isTomlTableHeader(line: string): boolean {
    return /^\s*\[\[?[^\]\r\n]+\]\]?\s*(?:#.*)?(?:\r?\n)?$/.test(line);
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
    if (!PLUGIN_ID_PATTERN.test(pluginId)) {
        throw new Error(`invalid Codex plugin selector '${pluginId}'`);
    }
    withFileLock(configFile, "parax codex plugin state", () => {
        const content = readFileSync(configFile, "utf8");
        const lines = content.split(/(?<=\n)/);
        const active = activeTomlLines(lines);
        const header = `[plugins.${JSON.stringify(pluginId)}]`;
        const sectionStarts: number[] = [];
        for (let index = 0; index < lines.length; index++) {
            if (active[index] && lines[index]!.trim() === header) {
                sectionStarts.push(index);
            }
        }
        if (sectionStarts.length !== 1) {
            throw new Error(`Codex config must contain exactly one ${header}`);
        }
        const sectionStart = sectionStarts[0]!;
        let sectionEnd = lines.length;
        for (let index = sectionStart + 1; index < lines.length; index++) {
            if (active[index] && isTomlTableHeader(lines[index]!)) {
                sectionEnd = index;
                break;
            }
        }
        const enabledLines: number[] = [];
        for (let index = sectionStart + 1; index < sectionEnd; index++) {
            if (active[index] && /^\s*enabled\s*=/.test(lines[index]!)) {
                enabledLines.push(index);
            }
        }
        if (enabledLines.length === 0) {
            throw new Error(`Codex config ${header} is missing enabled`);
        }
        if (enabledLines.length !== 1) {
            throw new Error(`Codex config ${header} must contain exactly one enabled field`);
        }
        const enabledLine = enabledLines[0]!;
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
