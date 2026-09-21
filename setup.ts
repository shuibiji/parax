/**
 * @fileoverview 安装并修复 ParaX 宿主运行时与技能集成
 */
import {spawnSync} from "node:child_process";
import {
    copyFileSync,
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readlinkSync,
    readdirSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {createRequire} from "node:module";
import {homedir, tmpdir} from "node:os";
import {dirname, join, relative, resolve, sep} from "node:path";
import {withFileLock, withFileLockAsync, writeFileAtomic} from "./lib/file-transaction.ts";
import {
    ensureBrowserChromiumAsync,
    installBrowserChromiumDetailed,
    probeBrowserChromiumDetailed,
    type BrowserChromiumProbeResult,
} from "./lib/browser-setup.ts";
import {
    isOwnedRuntime,
    isOwnedRuntimeRoot,
    pathEntryExists,
    readParaxPackageName,
    runtimeRoot,
    writeRuntimeOwnership,
    type RuntimeInstallation,
} from "./lib/runtime-ownership.ts";
import {validateAllConfigs, type HostConfig} from "./scripts/host-config.ts";
import {ALL_HOST_CONFIGS, getHostConfig, resolveHostArg} from "./hosts";
import {externalSkillName, generatedSkillName} from "./scripts/host-docs.ts";
import {
    installCodexHooks,
} from "./lib/codex-hooks.ts";
import {
    codexPluginId,
    codexPluginPaths,
    listCodexMarketplaces,
    listInstalledCodexPlugins,
    marketplaceMatches,
    pluginMatches,
    removeCodexPlugin,
    type CodexPluginIdentity,
} from "./lib/codex-plugin.ts";
import {
    confirmSetupPlan,
    formatConfigChanges,
    promptForConfigChanges,
    promptForHosts,
    promptForSetupCapabilities,
    promptForSetupProfile,
    type InteractiveConfigChange,
    type InteractiveConfigSpec,
} from "./lib/interactive-prompts.ts";
import {
    assertCodegraphCommand,
    configureCodegraphHost,
    installCodegraphCli,
    probeCodegraphCliSetup,
    type CodegraphCliSetupStatus,
} from "./lib/codegraph-setup.ts";
import {
    enableContextModeHost,
    probeContextModeHost,
    type ContextModeHost,
    type ContextModeHostStatus,
} from "./lib/context-mode-setup.ts";
import {
    codexRuntimeEnvironment,
    installCodexCli,
    probeCodexSecondVoice,
    type CodexSecondVoiceStatus,
} from "./lib/codex-setup.ts";
import {setupCommandError} from "./lib/setup-command.ts";
import {stopAllClaudeRecoveryWorkers} from "./lib/claude-recovery.ts";
import {createSetupTui, type SetupTui} from "./lib/setup-tui.ts";
import {
    applyConfigChanges,
    currentInteractiveConfigSpecs,
    getConfigValue,
} from "./bin/parax-config.ts";
import {uiText} from "./lib/ui-locale.ts";
import {
    createSetupCapabilityPlan,
    isSetupCapability,
    isSetupProfile,
    type SetupCapability,
    type SetupCapabilityPlan,
    type SetupProfile,
} from "./lib/setup-plan.ts";

// ParaX 包根目录
const REPO_ROOT = import.meta.dirname!;
// 生成技能目录
const SKILLS_DIR = join(REPO_ROOT, "skills");
// ParaX 包清单
const PACKAGE_MANIFEST = JSON.parse(
    readFileSync(join(REPO_ROOT, "package.json"), "utf8"),
) as {version: string; dependencies?: Record<string, string>};
// 当前 ParaX 包版本
const PACKAGE_VERSION = PACKAGE_MANIFEST.version;
// 当前 Playwright 自动化版本
const PLAYWRIGHT_VERSION = PACKAGE_MANIFEST.dependencies?.playwright ?? "unknown";
// Claude 宿主配置
const CLAUDE_HOST = getHostConfig("claude");
// Claude 持久运行时根目录
const CLAUDE_RUNTIME_ROOT = join(homedir(), CLAUDE_HOST.globalRoot);
// Claude Code 技能目录
const CLAUDE_SKILLS_DIR = join(
    process.env["CLAUDE_CONFIG_DIR"] ?? join(homedir(), ".claude"),
    "skills",
);
// Claude Code 插件链接
const CLAUDE_PLUGIN_ROOT = join(CLAUDE_SKILLS_DIR, "parax");
// Claude 插件规范源目录
const CLAUDE_CANONICAL_PLUGIN_ROOT = join(CLAUDE_RUNTIME_ROOT, "claude-plugin");
// Codex 配置根目录
const CODEX_HOME = resolve(process.env["CODEX_HOME"] ?? join(homedir(), ".codex"));
// 旧版 Codex marketplace 运行时目录
const LEGACY_CODEX_RUNTIME_ROOT = join(homedir(), ".codex", "skills", "parax");
// 旧版 Codex marketplace 插件身份
const LEGACY_CODEX_PLUGIN_IDENTITY: CodexPluginIdentity = {
    name: "parax",
    marketplace: "parax-local",
    version: PACKAGE_VERSION,
};
// Claude Code 设置文件
const CLAUDE_SETTINGS = join(
    process.env["CLAUDE_CONFIG_DIR"] ?? join(homedir(), ".claude"),
    "settings.json",
);
// 旧版 Hook 所有权标记
const HOOK_SOURCE = "parax-npm-setup";
// 仅在构建阶段需要的依赖
const BUILD_ONLY_RUNTIME_DEPENDENCIES = new Set(["@chenglou/pretext"]);
// Setup 安装事务的锁定目标
const SETUP_TRANSACTION_TARGET = join(homedir(), ".parax", "setup");
// 完整 Setup 安装事务的等待上限
const SETUP_TRANSACTION_TIMEOUT_MS = 30 * 60_000;
// Setup 命令帮助文本
const SETUP_USAGE = [
    "Usage: parax setup [--host claude|codex|both|auto] [--default|--custom] [--with <capabilities>] [--quiet]",
    "       parax setup --repair [--quiet]",
    "",
    "  --host <host>  install Claude Code, Codex, both, or every detected host",
    "  --default      install selected hosts and Browser automation",
    "  --custom       install only explicitly selected capabilities",
    "  --with <list>  custom capabilities: browser,codex,codegraph,context-mode or none",
    "  --repair       repair every existing parax-owned host installation",
    "  --quiet        suppress setup progress",
    "  -h, --help     show this help and exit",
].join("\n");

/**
 * 读取并核验当前安装来源
 * @returns 经过校验的安装来源
 */
function runtimeInstallation(): RuntimeInstallation {
    const method = process.env["PARAX_INSTALL_METHOD"];
    if (method === undefined || method === "package" || method === "npm") {
        const declaredMode = process.env["PARAX_INSTALL_MODE"];
        if (method === "npm" && declaredMode !== "global" && declaredMode !== "npx") {
            throw new Error("PARAX_INSTALL_MODE must be 'global' or 'npx' for an npm installation");
        }
        const cache = process.env["npm_config_cache"];
        let relativeToNpx = "..";
        if (cache) {
            relativeToNpx = relative(join(resolve(cache), "_npx"), resolve(REPO_ROOT));
        }
        const fromNpxCache = relativeToNpx !== ""
            && relativeToNpx !== ".."
            && !relativeToNpx.startsWith(`..${sep}`);
        let mode: "global" | "npx" = "global";
        if (
            declaredMode === "npx"
            || (
                declaredMode === undefined
                && (fromNpxCache || process.env["npm_command"] === "exec")
            )
        ) {
            mode = "npx";
        }
        return {method: "npm", mode};
    }
    if (method !== "git") {
        throw new Error(`unsupported PARAX_INSTALL_METHOD '${method}'`);
    }
    const declared = process.env["PARAX_INSTALL_SOURCE"];
    if (!declared || resolve(declared) !== resolve(REPO_ROOT) || !existsSync(join(REPO_ROOT, ".git"))) {
        throw new Error("Git installation source does not match the parax checkout");
    }
    return {method: "git", source: resolve(REPO_ROOT)};
}

const INSTALLATION = runtimeInstallation();

/**
 * 返回 Codex 全局 Skill 发现目录
 * @param host Codex 宿主配置
 * @returns 全局 Skill 目录
 */
function codexSkillsRoot(host: HostConfig): string {
    const root = host.install.globalSkillRoot;
    if (host.install.linkingStrategy !== "symlink-generated" || !root) {
        throw new Error("Codex host is missing a global Skill root");
    }
    return join(homedir(), root);
}

// Claude Hook 命令
interface HookCommand {
    type: string;
    command: string;
    timeout?: number;
}
// Claude Hook 事件条目
interface HookEntry {
    _parax_source?: string;
    matcher?: string;
    hooks?: HookCommand[];
    [key: string]: unknown;
}
// Claude 设置中参与迁移的字段
interface ClaudeSettings {
    hooks?: Record<string, HookEntry[]>;
    [key: string]: unknown;
}

// 是否隐藏非交互进度
let QUIET = false;
// 是否由交互界面接管进度输出
let TUI_ACTIVE = false;

/**
 * 输出非交互安装进度
 * @param msg 进度文字
 */
function log(msg: string): void {
    if (!QUIET && !TUI_ACTIVE) {
        console.log(msg);
    }
}

/**
 * 强制重建目标符号链接但不沿链接删除源
 * @param src 链接源路径
 * @param dst 链接目标路径
 */
function linkForce(src: string, dst: string): void {
    mkdirSync(dirname(dst), {recursive: true});
    try {
        rmSync(dst, {recursive: true, force: true});
    } catch {
        // 目标不存在时直接创建链接
    }
    symlinkSync(src, dst, process.platform === "win32" ? "junction" : undefined);
}

/**
 * 强制复制运行时资源避免依赖临时缓存
 * @param src 复制源路径
 * @param dst 复制目标路径
 */
function copyForce(src: string, dst: string): void {
    mkdirSync(dirname(dst), {recursive: true});
    rmSync(dst, {recursive: true, force: true});
    cpSync(src, dst, {recursive: true, force: true, dereference: true});
}

/**
 * 将宿主声明的运行时资源复制到持久目录
 * @param host 宿主配置
 * @param targetRoot 持久运行时根目录
 */
function copyHostRuntimeAssets(host: HostConfig, targetRoot: string): void {
    for (const asset of host.runtimeRoot.globalSymlinks) {
        const source = join(REPO_ROOT, asset);
        if (existsSync(source)) {
            copyForce(source, join(targetRoot, asset));
        }
    }
    for (const [dir, files] of Object.entries(host.runtimeRoot.globalFiles ?? {})) {
        const targetDir = join(targetRoot, dir);
        mkdirSync(targetDir, {recursive: true});
        for (const file of files) {
            const source = join(REPO_ROOT, dir, file);
            if (existsSync(source)) {
                copyForce(source, join(targetDir, file));
            }
        }
    }
}

/**
 * 复制运行时依赖及其传递依赖
 * @param targetRoot 持久运行时根目录
 */
function copyRuntimeDependencies(targetRoot: string): void {
    const runtimeModules = join(targetRoot, "node_modules");
    rmSync(runtimeModules, {recursive: true, force: true});
    const sourcePackage = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
        dependencies?: Record<string, string>;
        optionalDependencies?: Record<string, string>;
    };
    const queue = [
        ...Object.keys(sourcePackage.dependencies ?? {})
            .filter((name) => !BUILD_ONLY_RUNTIME_DEPENDENCIES.has(name))
            .map((name) => ({
                name,
                requester: createRequire(join(REPO_ROOT, "package.json")),
                optional: false,
            })),
        ...Object.keys(sourcePackage.optionalDependencies ?? {}).map((name) => ({
            name,
            requester: createRequire(join(REPO_ROOT, "package.json")),
            optional: true,
        })),
    ];
    const copied = new Map<string, string>();

    while (queue.length > 0) {
        const item = queue.shift()!;
        let packageJson: string;
        try {
            packageJson = item.requester.resolve(`${item.name}/package.json`);
        } catch (error) {
            if (item.optional) {
                continue;
            }
            throw new Error(
                `cannot resolve runtime dependency ${item.name}: ${(error as Error).message}`,
            );
        }
        const packageRoot = dirname(packageJson);
        const prior = copied.get(item.name);
        if (prior) {
            if (prior !== packageRoot) {
                throw new Error(`runtime dependency ${item.name} resolves to multiple package roots`);
            }
            continue;
        }
        copied.set(item.name, packageRoot);
        const target = join(runtimeModules, item.name);
        mkdirSync(dirname(target), {recursive: true});
        cpSync(packageRoot, target, {
            recursive: true,
            force: true,
            dereference: true,
            /**
             * 排除依赖包内部的嵌套依赖目录
             * @param source 当前复制路径
             * @returns 是否复制当前路径
             */
            filter: (source) => !relative(packageRoot, source).split(sep).includes("node_modules"),
        });

        const manifest = JSON.parse(readFileSync(packageJson, "utf8")) as {
            dependencies?: Record<string, string>;
            optionalDependencies?: Record<string, string>;
        };
        const requester = createRequire(packageJson);
        queue.push(
            ...Object.keys(manifest.dependencies ?? {}).map((name) => ({name, requester, optional: false})),
            ...Object.keys(manifest.optionalDependencies ?? {}).map((name) => ({name, requester, optional: true})),
        );
    }
}

/**
 * 解析三段式发行版本
 * @param value 待解析的版本值
 * @returns 三段数字或空值
 */
function parseReleaseVersion(value: unknown): [number, number, number] | null {
    if (typeof value !== "string" || !/^\d+\.\d+\.\d+$/.test(value)) {
        return null;
    }
    const parts = value.split(".").map(Number);
    return [parts[0]!, parts[1]!, parts[2]!];
}

/**
 * 比较两个三段式发行版本
 * @param left 左侧版本
 * @param right 右侧版本
 * @returns 左侧较新时为正数较旧时为负数相等时为零
 */
function compareReleaseVersions(left: string, right: string): number {
    const leftSegments = parseReleaseVersion(left);
    const rightSegments = parseReleaseVersion(right);
    if (!leftSegments || !rightSegments) {
        throw new Error("cannot compare invalid ParaX release versions");
    }
    for (let index = 0; index < 3; index++) {
        if (leftSegments[index] !== rightSegments[index]) {
            return leftSegments[index]! - rightSegments[index]!;
        }
    }
    return 0;
}

/**
 * 读取已安装运行时中可验证的版本
 * @param host 宿主配置
 * @returns 包清单和所有权标记中的有效版本
 */
function installedRuntimeVersions(host: HostConfig): string[] {
    const roots = [runtimeRoot(host)];
    if (host.name === "codex" && isOwnedRuntimeRoot(LEGACY_CODEX_RUNTIME_ROOT)) {
        roots.push(LEGACY_CODEX_RUNTIME_ROOT);
    }
    const versions: string[] = [];
    for (const root of roots) {
        for (const path of [
            join(root, "package.json"),
            join(root, ".parax-owned.json"),
        ]) {
            try {
                const value = (
                    JSON.parse(readFileSync(path, "utf8")) as {version?: unknown}
                ).version;
                if (parseReleaseVersion(value)) {
                    versions.push(value as string);
                }
            } catch {
                // 缺失或损坏的单个文件由现有所有权证据触发修复
            }
        }
    }
    return versions;
}

/**
 * 判断宿主是否存在当前或可迁移的旧版运行时
 * @param host 宿主配置
 * @returns 是否存在归 ParaX 所有的安装
 */
function hasOwnedHostInstallation(host: HostConfig): boolean {
    return isOwnedRuntime(host)
        || (host.name === "codex" && isOwnedRuntimeRoot(LEGACY_CODEX_RUNTIME_ROOT));
}

/**
 * 拒绝覆盖不属于 ParaX 的宿主运行时或降级已安装版本
 * @param host 宿主配置
 */
function assertRuntimeAvailable(host: HostConfig): void {
    const root = runtimeRoot(host);
    if (pathEntryExists(root) && !isOwnedRuntime(host)) {
        throw new Error(
            `refusing to replace foreign ${host.name} runtime at ${root}; move it before setup`,
        );
    }
    if (!parseReleaseVersion(PACKAGE_VERSION)) {
        throw new Error(`invalid ParaX source version: ${PACKAGE_VERSION}`);
    }
    if (hasOwnedHostInstallation(host)) {
        const newer = installedRuntimeVersions(host)
            .find((version) => compareReleaseVersions(version, PACKAGE_VERSION) > 0);
        if (newer) {
            throw new Error(
                `refusing to downgrade ${host.name} runtime from ${newer} to ${PACKAGE_VERSION}`,
            );
        }
    }
}

/**
 * 列出可安装到 Claude Code 的生成技能
 * @returns 内部 Skill 名称列表
 */
function installableClaudeSkills(): string[] {
    return readdirSync(SKILLS_DIR, {withFileTypes: true})
        .filter((entry) =>
            entry.isDirectory()
            && existsSync(join(SKILLS_DIR, entry.name, "SKILL.md")),
        )
        .map((entry) => entry.name);
}

/**
 * 列出可安装到 Codex 的生成技能
 * @param host Codex 宿主配置
 * @returns 内部名称和外部名称列表
 */
function installableCodexSkills(host: HostConfig): Array<{name: string; externalName: string}> {
    const skip = new Set(["node_modules", ".git", "dist"]);
    const generation = host.generation;
    return readdirSync(SKILLS_DIR, {withFileTypes: true})
        .filter((entry) => {
            const name = entry.name;
            return entry.isDirectory()
                && !name.startsWith(".")
                && !skip.has(name)
                && existsSync(join(SKILLS_DIR, name, "SKILL.md.tmpl"))
                && (!generation.includeSkills?.length || generation.includeSkills.includes(name))
                && !generation.skipSkills?.includes(name);
        })
        .map((entry) => ({
            name: entry.name,
            externalName: generatedSkillName(entry.name, host),
        }));
}

/**
 * 检查命令是否位于 PATH
 * @param command 命令名称
 * @returns 命令是否可用
 */
function cliOnPath(command: string): boolean {
    return Bun.which(command) !== null;
}

/**
 * 判断旧版技能链接是否来自 ParaX 包
 * @param skillDir 技能目录
 * @returns 是否属于旧版 ParaX 安装
 */
function isLegacyParaxSkill(skillDir: string): boolean {
    const skillMd = join(skillDir, "SKILL.md");
    try {
        if (!lstatSync(skillMd).isSymbolicLink()) {
            return false;
        }
        const source = resolve(dirname(skillMd), readlinkSync(skillMd));
        const match = source.match(/^(.*)[/\\]skills[/\\][^/\\]+[/\\]SKILL\.md$/);
        return Boolean(match && readParaxPackageName(match[1]!) !== null);
    } catch {
        return false;
    }
}

/**
 * 判断 Claude 插件链接是否属于当前 ParaX 运行时
 * @param pluginRoot 插件链接路径
 * @returns 是否属于当前运行时
 */
function isCurrentClaudePlugin(pluginRoot: string): boolean {
    try {
        if (!lstatSync(pluginRoot).isSymbolicLink()) {
            return false;
        }
        const source = resolve(dirname(pluginRoot), readlinkSync(pluginRoot));
        return isOwnedRuntime(CLAUDE_HOST) && source === CLAUDE_CANONICAL_PLUGIN_ROOT;
    } catch {
        return false;
    }
}

/**
 * 判断旧平铺 Claude 技能是否属于当前 ParaX 运行时
 * @param skillDir 技能链接路径
 * @returns 是否属于当前运行时
 */
function isCurrentFlatClaudeSkill(skillDir: string): boolean {
    try {
        if (!lstatSync(skillDir).isSymbolicLink()) {
            return false;
        }
        const source = resolve(dirname(skillDir), readlinkSync(skillDir));
        const canonical = join(CLAUDE_RUNTIME_ROOT, "claude-skills");
        return isOwnedRuntime(CLAUDE_HOST) && source.startsWith(`${canonical}/`);
    } catch {
        return false;
    }
}

/**
 * 删除能够证明归属 ParaX 的旧平铺 Claude 技能
 */
function removeOwnedClaudeSkills(): void {
    if (!existsSync(CLAUDE_SKILLS_DIR)) {
        return;
    }
    for (const entry of readdirSync(CLAUDE_SKILLS_DIR)) {
        if (!entry.startsWith("parax-")) {
            continue;
        }
        const target = join(CLAUDE_SKILLS_DIR, entry);
        if (isCurrentFlatClaudeSkill(target) || isLegacyParaxSkill(target)) {
            rmSync(target, {recursive: true, force: true});
        }
    }
}

/**
 * 在目标缺失或确属 ParaX 时建立插件链接
 * @param src 插件源路径
 * @param dst 插件目标路径
 */
function linkOwnedPlugin(src: string, dst: string): void {
    if (pathEntryExists(dst) && !isCurrentClaudePlugin(dst) && !isLegacyParaxSkill(dst)) {
        throw new Error(
            `refusing to replace foreign Claude plugin at ${dst}; move it before setup`,
        );
    }
    linkForce(src, dst);
}

/**
 * 判断 Codex 技能链接是否属于当前 ParaX 运行时
 * @param skillDir 技能目录
 * @param host Codex 宿主配置
 * @returns 是否属于当前运行时
 */
function isCurrentCodexSkill(skillDir: string, host: HostConfig): boolean {
    try {
        if (!lstatSync(skillDir).isSymbolicLink()) {
            return false;
        }
        const source = resolve(dirname(skillDir), readlinkSync(skillDir));
        const canonical = join(runtimeRoot(host), "codex-skills");
        return isOwnedRuntime(host)
            && (source === canonical || source.startsWith(`${canonical}/`));
    } catch {
        return false;
    }
}

/**
 * 判断 Codex 技能链接是否来自旧版 ParaX 包
 * @param skillDir 技能目录
 * @returns 是否属于旧版 ParaX 安装
 */
function isLegacyCodexSkill(skillDir: string): boolean {
    try {
        if (!lstatSync(skillDir).isSymbolicLink()) {
            return false;
        }
        const source = resolve(dirname(skillDir), readlinkSync(skillDir));
        const match = source.match(/^(.*)[/\\]\.agents[/\\]skills[/\\]parax-[^/\\]+$/);
        return Boolean(match && readParaxPackageName(match[1]!) !== null);
    } catch {
        return false;
    }
}

/**
 * 在目标缺失或确属 ParaX 时建立 Codex Skill 链接
 * @param src Skill 源路径
 * @param dst Skill 目标路径
 * @param host Codex 宿主配置
 */
function linkOwnedCodexSkill(src: string, dst: string, host: HostConfig): void {
    if (
        pathEntryExists(dst)
        && !isCurrentCodexSkill(dst, host)
        && !isLegacyCodexSkill(dst)
    ) {
        throw new Error(
            `refusing to replace foreign Codex skill at ${dst}; move it before setup`,
        );
    }
    linkForce(src, dst);
}

/**
 * 拒绝覆盖目标宿主中的外来同名技能
 * @param host 宿主配置
 */
function assertSkillsAvailable(host: HostConfig): void {
    if (host.name === "claude") {
        if (
            pathEntryExists(CLAUDE_PLUGIN_ROOT)
            && !isCurrentClaudePlugin(CLAUDE_PLUGIN_ROOT)
        ) {
            throw new Error(
                `refusing to replace foreign Claude plugin at ${CLAUDE_PLUGIN_ROOT}; move it before setup`,
            );
        }
        for (const name of installableClaudeSkills()) {
            const legacyName = externalSkillName(name);
            const target = join(CLAUDE_SKILLS_DIR, legacyName);
            if (
                pathEntryExists(target)
                && !isCurrentFlatClaudeSkill(target)
                && !isLegacyParaxSkill(target)
            ) {
                throw new Error(
                    `foreign legacy Claude skill blocks migration at ${target}; move it before setup`,
                );
            }
        }
        return;
    }

    if (cliOnPath("codex")) {
        const legacyPaths = codexPluginPaths(
            LEGACY_CODEX_RUNTIME_ROOT,
            LEGACY_CODEX_PLUGIN_IDENTITY,
        );
        const marketplace = listCodexMarketplaces(REPO_ROOT)
            .find((row) => row.name === LEGACY_CODEX_PLUGIN_IDENTITY.marketplace);
        if (
            marketplace
            && !marketplaceMatches(marketplace, legacyPaths, LEGACY_CODEX_PLUGIN_IDENTITY)
        ) {
            throw new Error(
                `refusing to replace foreign Codex marketplace ${LEGACY_CODEX_PLUGIN_IDENTITY.marketplace} at ${String(marketplace.root)}`,
            );
        }
        const pluginId = codexPluginId(LEGACY_CODEX_PLUGIN_IDENTITY);
        const plugin = listInstalledCodexPlugins(REPO_ROOT)
            .find((row) => row.pluginId === pluginId);
        if (plugin && !pluginMatches(plugin, legacyPaths, LEGACY_CODEX_PLUGIN_IDENTITY)) {
            throw new Error(`refusing to replace foreign Codex plugin ${pluginId}`);
        }
    }

    const hostSkills = codexSkillsRoot(host);
    for (const {externalName} of installableCodexSkills(host)) {
        const target = join(hostSkills, externalName);
        if (
            pathEntryExists(target)
            && !isCurrentCodexSkill(target, host)
            && !isLegacyCodexSkill(target)
        ) {
            throw new Error(
                `refusing to replace foreign Codex skill at ${target}; move it before setup`,
            );
        }
    }
}

/**
 * 将 Claude 技能中的运行时占位符改写为持久路径
 * @param source 原始技能内容
 * @param runtimeRoot 持久运行时根目录
 * @returns 保留原始 Skill 名称的安装内容
 */
export function rewriteClaudeSkill(
    source: string,
    runtimeRoot = CLAUDE_RUNTIME_ROOT,
): string {
    return source.split("${PARAX_ROOT}").join(runtimeRoot);
}

/**
 * 写入 Claude 本地插件清单
 * @param pluginRoot 规范插件根目录
 */
function writeClaudePluginManifest(pluginRoot: string): void {
    const metadata = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
        version?: unknown;
    };
    if (typeof metadata.version !== "string" || !/^\d+\.\d+\.\d+$/.test(metadata.version)) {
        throw new Error("package.json must contain an npm-compatible version");
    }
    const manifestDir = join(pluginRoot, ".claude-plugin");
    mkdirSync(manifestDir, {recursive: true});
    writeFileSync(
        join(manifestDir, "plugin.json"),
        JSON.stringify({
            name: "parax",
            description: "PRD-driven, gated, traceable agent workflows for Claude Code.",
            version: metadata.version,
        }, null, 2) + "\n",
        "utf8",
    );
}

/**
 * 安装全部 Claude 技能并迁移旧平铺链接
 * @returns 插件包含的技能数量
 */
function installClaudeSkills(): number {
    rmSync(CLAUDE_CANONICAL_PLUGIN_ROOT, {recursive: true, force: true});
    const canonicalSkills = join(CLAUDE_CANONICAL_PLUGIN_ROOT, "skills");
    mkdirSync(canonicalSkills, {recursive: true});
    mkdirSync(CLAUDE_SKILLS_DIR, {recursive: true});
    writeClaudePluginManifest(CLAUDE_CANONICAL_PLUGIN_ROOT);
    writeClaudePluginHooks(CLAUDE_CANONICAL_PLUGIN_ROOT);

    let installed = 0;
    for (const name of installableClaudeSkills()) {
        const canonical = join(canonicalSkills, name);
        mkdirSync(canonical, {recursive: true});
        writeFileSync(
            join(canonical, "SKILL.md"),
            rewriteClaudeSkill(readFileSync(join(SKILLS_DIR, name, "SKILL.md"), "utf8")),
            "utf8",
        );
        const sections = join(SKILLS_DIR, name, "sections");
        if (existsSync(sections)) {
            for (const file of readdirSync(sections)) {
                if (!file.endsWith(".md") || file.endsWith(".md.tmpl")) {
                    continue;
                }
                const target = join(canonical, "sections", file);
                mkdirSync(dirname(target), {recursive: true});
                writeFileSync(
                    target,
                    rewriteClaudeSkill(readFileSync(join(sections, file), "utf8")),
                    "utf8",
                );
                copyFileSync(target, join(CLAUDE_RUNTIME_ROOT, "skills", name, "sections", file));
            }
        }
        installed++;
    }

    rmSync(join(CLAUDE_RUNTIME_ROOT, "claude-skills"), {recursive: true, force: true});
    linkOwnedPlugin(CLAUDE_CANONICAL_PLUGIN_ROOT, CLAUDE_PLUGIN_ROOT);
    removeOwnedClaudeSkills();
    return installed;
}

/**
 * 读取并校验 Claude 设置
 * @returns 当前 Claude 设置
 */
function readSettings(): ClaudeSettings {
    if (!existsSync(CLAUDE_SETTINGS)) {
        return {};
    }
    const parsed = JSON.parse(readFileSync(CLAUDE_SETTINGS, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error(`${CLAUDE_SETTINGS} must contain a JSON object`);
    }
    return parsed as ClaudeSettings;
}

/**
 * 备份并原子写入 Claude 设置
 * @param settings 待保存的 Claude 设置
 */
function writeSettings(settings: ClaudeSettings): void {
    mkdirSync(dirname(CLAUDE_SETTINGS), {recursive: true});
    if (existsSync(CLAUDE_SETTINGS)) {
        copyFileSync(CLAUDE_SETTINGS, `${CLAUDE_SETTINGS}.bak`);
    }
    writeFileAtomic(CLAUDE_SETTINGS, JSON.stringify(settings, null, 2) + "\n");
}

/**
 * 写入指向持久运行时的 Claude 插件 Hook
 * @param pluginRoot 插件根目录
 */
function writeClaudePluginHooks(pluginRoot: string): void {
    const target = join(pluginRoot, "hooks", "hooks.json");
    mkdirSync(dirname(target), {recursive: true});
    writeFileSync(
        target,
        readFileSync(join(REPO_ROOT, "hooks", "hooks.json"), "utf8")
            .split("${PARAX_ROOT}")
            .join(CLAUDE_RUNTIME_ROOT),
        "utf8",
    );
}

/**
 * 删除旧版 settings 中的 ParaX Hook
 */
function removeLegacyClaudeHooks(): void {
    withFileLock(CLAUDE_SETTINGS, "parax setup", () => {
        const settings = readSettings();
        const hooks = settings.hooks ?? {};
        let changed = false;
        for (const event of Object.keys(hooks)) {
            const entries = hooks[event] ?? [];
            hooks[event] = entries.filter((entry) => {
                const ownedByMarker = entry._parax_source === HOOK_SOURCE;
                const ownedByCommand = (entry.hooks ?? []).some(
                    (hook) => (
                        hook.command.includes(CLAUDE_RUNTIME_ROOT)
                        && hook.command.includes("/hosts/claude/hooks/")
                    ),
                );
                const owned = ownedByMarker || ownedByCommand;
                changed ||= owned;
                return !owned;
            });
            if (hooks[event]!.length === 0) {
                delete hooks[event];
            }
        }
        if (changed) {
            settings.hooks = hooks;
            writeSettings(settings);
        }
    });
}

/**
 * 安装 Claude 运行时、技能和 Hook
 * @param host Claude 宿主配置
 */
function installClaude(host: HostConfig): void {
    const recovery = stopAllClaudeRecoveryWorkers();
    if (recovery.refused > 0 || recovery.stale > 0) {
        throw new Error(
            "Claude recovery workers could not be stopped safely "
            + `(refused: ${recovery.refused}, stale: ${recovery.stale})`,
        );
    }
    if (isOwnedRuntime(host)) {
        // 先写 ownership marker，再覆盖可能作为所有权证据的 bin 链，避免复制中途失去证明
        writeRuntimeOwnership(host, REPO_ROOT, INSTALLATION);
    }
    mkdirSync(CLAUDE_RUNTIME_ROOT, {recursive: true});
    copyHostRuntimeAssets(host, CLAUDE_RUNTIME_ROOT);
    copyRuntimeDependencies(CLAUDE_RUNTIME_ROOT);
    const installed = installClaudeSkills();
    removeLegacyClaudeHooks();
    writeRuntimeOwnership(host, REPO_ROOT, INSTALLATION);
    log(`parax: installed ${installed} Claude skills at ${CLAUDE_PLUGIN_ROOT}`);
    log(`  runtime root: ${CLAUDE_RUNTIME_ROOT}`);
}

/**
 * 删除 Setup 以前留在源码目录中的 Codex 生成文件
 * @param host Codex 宿主配置
 */
function removeOwnedCodexBuildOutput(host: HostConfig): void {
    const skillsRoot = join(REPO_ROOT, host.hostSubdir, "skills");
    if (!existsSync(skillsRoot)) {
        return;
    }
    for (const entry of readdirSync(skillsRoot, {withFileTypes: true})) {
        if (!entry.isDirectory()) {
            continue;
        }
        const skillFile = join(skillsRoot, entry.name, "SKILL.md");
        if (!existsSync(skillFile)) {
            continue;
        }
        const content = readFileSync(skillFile, "utf8");
        const source = content.match(/<!-- AUTO-GENERATED from ([^/]+)\/SKILL\.md\.tmpl/);
        if (!source) {
            continue;
        }
        const sourceName = source[1]!;
        if (
            !existsSync(join(SKILLS_DIR, sourceName, "SKILL.md.tmpl"))
            || (entry.name !== sourceName && entry.name !== externalSkillName(sourceName))
        ) {
            continue;
        }
        rmSync(join(skillsRoot, entry.name), {recursive: true, force: true});
    }
    if (readdirSync(skillsRoot).length === 0) {
        rmSync(skillsRoot, {recursive: true, force: true});
    }
    const hostRoot = dirname(skillsRoot);
    if (existsSync(hostRoot) && readdirSync(hostRoot).length === 0) {
        rmSync(hostRoot, {recursive: true, force: true});
    }
}

/**
 * 构建并安装 Codex 运行时和带前缀的 Skill
 * @param host Codex 宿主配置
 */
function installCodex(host: HostConfig): void {
    const buildRoot = mkdtempSync(join(tmpdir(), "parax-codex-build-"));
    try {
        log(`parax: building ${host.name} skills...`);
        const build = spawnSync("bun", [join(REPO_ROOT, "scripts", "gen-skill-docs.ts")], {
            cwd: REPO_ROOT,
            env: {
                ...process.env,
                PARAX_GENERATED_ROOT: buildRoot,
                PARAX_HOST: host.name,
            },
            encoding: "utf8",
            stdio: QUIET || TUI_ACTIVE ? ["ignore", "pipe", "pipe"] : "inherit",
        });
        if (build.status !== 0) {
            let details = "";
            if (build.stderr?.trim()) {
                details = `\n${build.stderr.trim()}`;
            }
            throw new Error(`${host.name} build exited ${build.status ?? "unknown"}${details}`);
        }
        if (isOwnedRuntime(host)) {
            // 复制运行时前先保留所有权证据
            writeRuntimeOwnership(host, REPO_ROOT, INSTALLATION);
        }

        const root = runtimeRoot(host);
        mkdirSync(root, {recursive: true});
        copyHostRuntimeAssets(host, root);
        copyRuntimeDependencies(root);
        writeRuntimeOwnership(host, REPO_ROOT, INSTALLATION);

        const generatedDir = join(buildRoot, host.hostSubdir, "skills");
        const canonicalRoot = join(root, "codex-skills");
        rmSync(canonicalRoot, {recursive: true, force: true});
        mkdirSync(canonicalRoot, {recursive: true});
        const hostSkills = codexSkillsRoot(host);
        mkdirSync(hostSkills, {recursive: true});

        for (const entry of readdirSync(hostSkills)) {
            const target = join(hostSkills, entry);
            if (
                entry.startsWith("parax-")
                && (isCurrentCodexSkill(target, host) || isLegacyCodexSkill(target))
            ) {
                rmSync(target, {recursive: true, force: true});
            }
        }

        let linked = 0;
        for (const {externalName} of installableCodexSkills(host)) {
            const generated = join(generatedDir, externalName);
            if (!existsSync(join(generated, "SKILL.md"))) {
                continue;
            }
            const canonical = join(canonicalRoot, externalName);
            copyForce(generated, canonical);
            linkOwnedCodexSkill(canonical, join(hostSkills, externalName), host);
            linked++;
        }

        if (cliOnPath("codex")) {
            const removed = removeCodexPlugin(
                LEGACY_CODEX_RUNTIME_ROOT,
                LEGACY_CODEX_PLUGIN_IDENTITY,
                REPO_ROOT,
            );
            if (removed.foreignRegistration) {
                throw new Error("refusing to remove a foreign Codex plugin registration");
            }
        }
        if (
            resolve(LEGACY_CODEX_RUNTIME_ROOT) !== resolve(root)
            && isOwnedRuntimeRoot(LEGACY_CODEX_RUNTIME_ROOT)
        ) {
            rmSync(LEGACY_CODEX_RUNTIME_ROOT, {recursive: true, force: true});
        }
        removeOwnedCodexBuildOutput(host);
        const hooks = installCodexHooks(
            root,
            CODEX_HOME,
            [LEGACY_CODEX_RUNTIME_ROOT],
        );

        log(`parax: linked ${linked} ${host.name} skills into ${hostSkills}/parax-*`);
        log(`  hooks: ${hooks.path}${hooks.changed ? " (updated)" : " (unchanged)"}`);
        log(`  runtime root: ${root}`);
    } finally {
        rmSync(buildRoot, {recursive: true, force: true});
    }
}

/**
 * 将安装动作分派到目标宿主实现
 * @param host 目标宿主配置
 */
function installFor(host: HostConfig): void {
    if (host.name === "claude") {
        installClaude(host);
    } else if (host.name === "codex") {
        installCodex(host);
    } else {
        console.error(`parax setup: no installer for host '${host.name}' yet`);
        process.exit(1);
    }
}

/**
 * 确保 Playwright Chromium 已安装并能启动
 * @param tui 安装向导界面
 * @param initial 首次启动检查结果
 * @returns Chromium 最终状态说明
 */
async function ensureChromiumAvailable(
    tui: SetupTui,
    initial: BrowserChromiumProbeResult,
): Promise<string> {
    if (initial.ok) {
        return uiText("setup.status.ready");
    }
    await tui.step(
        uiText("setup.chromium.installing"),
        uiText("setup.chromium.installed"),
        async () => {
            await ensureBrowserChromiumAsync({
                /**
                 * 探测 Chromium 当前状态
                 * @returns Chromium 探测结果
                 */
                probe: () => probeBrowserChromiumDetailed(REPO_ROOT),
                /**
                 * 安装 Playwright Chromium
                 * @returns 安装结果
                 */
                install: () => installBrowserChromiumDetailed(REPO_ROOT),
            });
        },
    );
    return uiText("setup.status.installedVerified");
}

/**
 * 返回 Codex 双声的展示状态
 * @param status Codex 双声当前状态
 * @returns 双声状态说明
 */
function codexSecondVoiceLabel(status: CodexSecondVoiceStatus): string {
    switch (status.state) {
        case "ready":
            return status.version || uiText("setup.status.ready");
        case "missing":
            return uiText("setup.status.notInstalled");
        case "auth-required":
            return uiText("setup.status.signInRequired");
        case "version-bad":
            return uiText("setup.status.needsUpdate", {
                version: status.version || uiText("setup.status.installedVersion"),
            });
        case "unknown":
            return uiText("setup.status.unavailable");
    }
}

/**
 * 确保 Codex CLI 已安装并返回认证状态
 * @param tui 安装向导界面
 * @param initial Codex 初始状态
 * @returns Codex 最终状态说明
 */
async function ensureCodexAvailable(
    tui: SetupTui,
    initial: CodexSecondVoiceStatus,
): Promise<string> {
    if (initial.state === "ready" || initial.state === "auth-required") {
        return codexSecondVoiceLabel(initial);
    }
    if (initial.state === "unknown") {
        let details = "";
        if (initial.reason) {
            details = `\n${initial.reason}`;
        }
        throw new Error(`Codex readiness could not be determined${details}`);
    }

    let progressLabel = uiText("setup.codex.installing");
    if (initial.state === "version-bad") {
        progressLabel = uiText("setup.codex.updating");
    }
    await tui.step(
        progressLabel,
        uiText("setup.codex.installed"),
        async () => {
            const result = await installCodexCli(process.cwd());
            if (!result.ok) {
                throw new Error(`Codex installation failed\n${setupCommandError(result)}`);
            }
        },
    );
    const status = probeCodexSecondVoice(REPO_ROOT, codexRuntimeEnvironment());
    if (
        status.state === "missing"
        || status.state === "version-bad"
        || status.state === "unknown"
    ) {
        let details = "";
        if (status.reason) {
            details = `\n${status.reason}`;
        }
        throw new Error(`Codex was installed but is not ready${details}`);
    }
    if (status.state === "auth-required") {
        return uiText("setup.codex.installedLogin");
    }
    return codexSecondVoiceLabel(status);
}

/**
 * Codegraph 安装和宿主配置结果
 */
interface CodegraphEnableResult {
    status: string;
    hostLines: string[];
    failures: string[];
}

/**
 * 启用 Codegraph 并分别配置每个宿主
 * @param tui 安装向导界面
 * @param targets 选中的宿主
 * @param initial Codegraph 初始状态
 * @returns CLI 状态宿主结果和失败说明
 */
async function enableCodegraph(
    tui: SetupTui,
    targets: readonly HostConfig[],
    initial: CodegraphCliSetupStatus,
): Promise<CodegraphEnableResult> {
    let status = initial;
    if (!status.cliAvailable) {
        try {
            await tui.step(
                uiText("setup.codegraph.installing"),
                uiText("setup.codegraph.installed"),
                async () => {
                    assertCodegraphCommand(
                        await installCodegraphCli(process.cwd()),
                        "Codegraph installation",
                    );
                },
            );
        } catch (error) {
            const message = setupErrorMessage(error);
            return {
                status: uiText("setup.status.failed"),
                hostLines: targets.map((host) =>
                    uiText("setup.summary.codegraphHost", {
                        host: host.displayName,
                        value: uiText("setup.status.unavailable"),
                    })),
                failures: [`Codegraph CLI: ${message}`],
            };
        }
        status = probeCodegraphCliSetup();
        if (!status.cliAvailable) {
            const message = `Codegraph was installed but is not available in this shell\n${status.cliError}`;
            return {
                status: uiText("setup.status.failed"),
                hostLines: targets.map((host) =>
                    uiText("setup.summary.codegraphHost", {
                        host: host.displayName,
                        value: uiText("setup.status.unavailable"),
                    })),
                failures: [`Codegraph CLI: ${message}`],
            };
        }
    }

    const failures: string[] = [];
    const hostLines: string[] = [];
    for (const host of targets) {
        try {
            await tui.step(
                uiText("setup.codegraph.enabling", {host: host.displayName}),
                uiText("setup.codegraph.enabled", {host: host.displayName}),
                async () => {
                    assertCodegraphCommand(
                        await configureCodegraphHost(host.name, process.cwd()),
                        `Codegraph ${host.displayName} configuration`,
                    );
                },
            );
            hostLines.push(uiText("setup.summary.codegraphHost", {
                host: host.displayName,
                value: uiText("setup.status.ready"),
            }));
        } catch (error) {
            const message = setupErrorMessage(error);
            failures.push(`Codegraph ${host.displayName}: ${message}`);
            hostLines.push(uiText("setup.summary.codegraphHost", {
                host: host.displayName,
                value: uiText("setup.status.failed"),
            }));
        }
    }
    let finalStatus = uiText("setup.codegraph.enabledDetail", {
        version: status.version,
    });
    if (failures.length > 0) {
        finalStatus = uiText("setup.status.failed");
    }
    return {
        status: finalStatus,
        hostLines,
        failures,
    };
}

// 已确认的 Setup 方案
interface SetupSelection {
    profile: SetupProfile;
    capabilities: SetupCapabilityPlan;
    configChanges: InteractiveConfigChange[];
    configSpecs: InteractiveConfigSpec[];
}

// Default Setup 中需要明确展示的高影响配置
const DEFAULT_SETUP_CONFIG_ROWS = [
    ["branch_naming_default", "setup.status.branchNaming"],
    ["update_check", "config.label.update_check"],
    ["auto_upgrade", "config.label.auto_upgrade"],
    ["claude_api_recovery", "config.label.claude_api_recovery"],
    ["cross_project_learnings", "config.label.cross_project_learnings"],
    ["question_tuning", "config.label.question_tuning"],
] as const;

/**
 * 返回配置值的本地化展示文字
 * @param value 配置值
 * @returns 本地化值或原值
 */
function setupConfigValueLabel(value: string): string {
    const key = `config.value.${value}`;
    const label = uiText(key);
    return label === key ? value : label;
}

/**
 * 生成 Default Setup 的配置状态行
 * @returns 高影响配置的状态行
 */
function defaultSetupStatusRows(): Array<{
    label: string;
    value: string;
    state: "ready";
}> {
    return DEFAULT_SETUP_CONFIG_ROWS.map(([configKey, labelKey]) => {
        const value = getConfigValue(configKey);
        if (value === null) {
            throw new Error(`unknown Setup config key: ${configKey}`);
        }
        return {
            label: uiText(labelKey),
            value: setupConfigValueLabel(value),
            state: "ready",
        };
    });
}

/**
 * 将宿主配置缩窄为 Context Mode 支持的宿主名称
 * @param host 宿主配置
 * @returns Context Mode 宿主名称
 */
function setupContextModeHost(host: HostConfig): ContextModeHost {
    if (host.name === "claude" || host.name === "codex") {
        return host.name;
    }
    throw new Error(`unsupported Context Mode host: ${host.name}`);
}

/**
 * Context Mode 安装和宿主配置结果
 */
interface ContextModeEnableResult {
    status: string;
    hostLines: string[];
    restartLines: string[];
    failures: string[];
}

/**
 * 为每个目标宿主启用 Context Mode
 * @param tui 安装向导界面
 * @param targets 选中的宿主
 * @returns 总状态宿主状态和失败说明
 */
async function enableContextMode(
    tui: SetupTui,
    targets: readonly HostConfig[],
): Promise<ContextModeEnableResult> {
    const hostLines: string[] = [];
    const restartLines: string[] = [];
    const failures: string[] = [];
    for (const host of targets) {
        try {
            let alreadyInstalled = false;
            let version = "";
            await tui.step(
                uiText("setup.contextMode.enabling", {host: host.displayName}),
                uiText("setup.contextMode.enabled", {host: host.displayName}),
                async () => {
                    const result = await enableContextModeHost(
                        setupContextModeHost(host),
                        process.cwd(),
                    );
                    if (!result.ok) {
                        throw new Error(result.error);
                    }
                    alreadyInstalled = result.alreadyInstalled;
                    version = result.version;
                },
            );
            const value = alreadyInstalled && version
                ? uiText("setup.status.unchangedVersion", {version})
                : uiText("setup.status.installedVerified");
            hostLines.push(uiText("setup.summary.contextModeHost", {
                host: host.displayName,
                value,
            }));
            if (!alreadyInstalled) {
                restartLines.push(uiText("setup.summary.contextModeRestart", {
                    host: host.displayName,
                }));
            }
        } catch (error) {
            const message = setupErrorMessage(error);
            failures.push(`Context Mode ${host.displayName}: ${message}`);
            hostLines.push(uiText("setup.summary.contextModeHost", {
                host: host.displayName,
                value: uiText("setup.status.failed"),
            }));
        }
    }
    return {
        status: failures.length === 0
            ? uiText("setup.status.ready")
            : uiText("setup.status.failed"),
        hostLines,
        restartLines,
        failures,
    };
}

// 安装宿主时使用的模式和交互方案
interface InstallTargetsOptions {
    repair?: boolean;
    selection?: SetupSelection;
}

/**
 * 将未知错误转为可展示文字
 * @param error 捕获到的错误
 * @returns 错误说明
 */
function setupErrorMessage(error: unknown): string {
    if (error instanceof Error) {
        return error.message;
    }
    return String(error);
}

/**
 * 检查宿主命令或别名是否可用
 * @param host 宿主配置
 * @returns 宿主命令是否位于 PATH
 */
function hostCliAvailable(host: HostConfig): boolean {
    return [host.cliCommand, ...(host.cliAliases ?? [])].some(cliOnPath);
}

/**
 * 计算当前安装计划的真实执行步骤数
 * @param targets 已选择的宿主
 * @param selection 安装计划
 * @param chromium Chromium 初始状态
 * @param codex Codex 初始状态
 * @param codegraph Codegraph 初始状态
 * @returns 会进入进度界面的步骤数
 */
function setupStepCount(
    targets: readonly HostConfig[],
    selection: SetupSelection | undefined,
    chromium: BrowserChromiumProbeResult,
    codex: CodexSecondVoiceStatus,
    codegraph: CodegraphCliSetupStatus,
): number {
    if (!selection) {
        return targets.length;
    }
    let total = targets.length;
    if (selection.capabilities.browser && !chromium.ok) {
        total++;
    }
    if (
        selection.capabilities.codex
        && (codex.state === "missing" || codex.state === "version-bad")
    ) {
        total++;
    }
    if (selection.capabilities.codegraph) {
        total += targets.length + (codegraph.cliAvailable ? 0 : 1);
    }
    if (selection.capabilities.contextMode) {
        total += targets.length;
    }
    if (selection.configChanges.length > 0) {
        total++;
    }
    return total;
}

/**
 * 安装 ParaX 到选中的宿主并配置运行依赖
 * @param targets 选中的宿主
 * @param tui 安装向导界面
 * @param options 安装模式和计划
 */
async function installTargetsUnlocked(
    targets: readonly HostConfig[],
    tui: SetupTui,
    options: InstallTargetsOptions = {},
): Promise<void> {
    const repair = options.repair ?? false;
    const selection = options.selection;

    const chromium = probeBrowserChromiumDetailed(REPO_ROOT);
    const codegraph = probeCodegraphCliSetup();
    const contextMode = selection?.capabilities.contextMode
        ? new Map<string, ContextModeHostStatus>(
            targets.map((host) => [
                host.name,
                probeContextModeHost(setupContextModeHost(host), process.cwd()),
            ]),
        )
        : new Map<string, ContextModeHostStatus>();
    const codexEnvironment = codexRuntimeEnvironment();
    const initialCodex = probeCodexSecondVoice(REPO_ROOT, codexEnvironment);
    let codexState: "ready" | "optional" = "optional";
    if (initialCodex.state === "ready") {
        codexState = "ready";
    }
    let chromiumValue = uiText("setup.status.notInstalled");
    let chromiumState: "ready" | "optional" = "optional";
    if (chromium.ok) {
        chromiumValue = uiText("setup.status.ready");
        chromiumState = "ready";
    }
    let codegraphValue = uiText("setup.status.notInstalled");
    let codegraphState: "ready" | "optional" = "optional";
    if (codegraph.cliAvailable) {
        codegraphValue = codegraph.version;
        codegraphState = "ready";
    }
    const contextModeHosts = targets.filter((host) => {
        const status = contextMode.get(host.name);
        return status?.installed === true && status.enabled;
    });
    let contextModeValue = uiText("setup.status.notInstalled");
    let contextModeState: "ready" | "optional" = "optional";
    if (contextModeHosts.length === targets.length) {
        const versions = [...new Set(contextModeHosts
            .map((host) => contextMode.get(host.name)?.version)
            .filter((version): version is string => Boolean(version)))];
        contextModeValue = versions.length > 0
            ? versions.join(", ")
            : uiText("setup.status.ready");
        contextModeState = "ready";
    } else if (contextModeHosts.length > 0) {
        contextModeValue = contextModeHosts.map(({displayName}) => displayName).join(", ");
    }
    const defaultStatusRows = selection?.profile === "default"
        ? defaultSetupStatusRows()
        : [];
    tui.status([
        {
            label: uiText("setup.status.hostTarget"),
            value: targets.map(({displayName}) => displayName).join(", "),
            state: "action",
        },
        {
            label: uiText("setup.status.codexSecondVoice"),
            value: codexSecondVoiceLabel(initialCodex),
            state: codexState,
        },
        {
            label: uiText("setup.status.chromium"),
            value: chromiumValue,
            state: chromiumState,
        },
        {
            label: uiText("setup.status.codegraph"),
            value: codegraphValue,
            state: codegraphState,
        },
        {
            label: uiText("setup.status.contextMode"),
            value: contextModeValue,
            state: contextModeState,
        },
        ...defaultStatusRows,
    ]);
    tui.setStepTotal(setupStepCount(targets, selection, chromium, initialCodex, codegraph));

    const failures: string[] = [];
    const hostIntegration = new Map<string, boolean>();
    let codexStatus = uiText("setup.status.skipped");
    if (initialCodex.state === "ready" || initialCodex.state === "auth-required") {
        codexStatus = codexSecondVoiceLabel(initialCodex);
    }
    let codexDependencyReady = selection?.capabilities.codex !== true
        || initialCodex.state === "ready"
        || initialCodex.state === "auth-required";
    if (selection?.capabilities.codex) {
        try {
            codexStatus = await ensureCodexAvailable(tui, initialCodex);
            codexDependencyReady = true;
        } catch (error) {
            const message = setupErrorMessage(error);
            failures.push(`Codex CLI: ${message}`);
            codexStatus = uiText("setup.status.failed");
            codexDependencyReady = false;
            process.stderr.write(`Codex CLI: ${message}\n`);
        }
    }

    for (const host of targets) {
        const label = uiText("setup.host.installing", {host: host.displayName});
        if (host.name === "codex" && !codexDependencyReady) {
            hostIntegration.set(host.name, false);
            continue;
        }
        try {
            assertRuntimeAvailable(host);
            assertSkillsAvailable(host);
            await tui.step(
                label,
                uiText("setup.host.ready", {host: host.displayName}),
                () => installFor(host),
            );
            hostIntegration.set(host.name, true);
        } catch (error) {
            const message = setupErrorMessage(error);
            failures.push(`${host.displayName}: ${message}`);
            hostIntegration.set(host.name, false);
            process.stderr.write(`${label}: ${message}\n`);
        }
    }

    let chromiumStatus = uiText("setup.status.skipped");
    if (chromium.ok) {
        chromiumStatus = uiText("setup.status.ready");
    }
    if (selection?.capabilities.browser && !chromium.ok) {
        try {
            chromiumStatus = await ensureChromiumAvailable(tui, chromium);
        } catch (error) {
            const message = setupErrorMessage(error);
            failures.push(`Browser automation: ${message}`);
            chromiumStatus = uiText("setup.status.failed");
            process.stderr.write(`Browser automation: ${message}\n`);
        }
    }

    let codegraphStatus = uiText("setup.status.skipped");
    if (codegraph.cliAvailable) {
        codegraphStatus = uiText("setup.status.unchangedVersion", {
            version: codegraph.version,
        });
    }
    let codegraphHostLines: string[] = [];
    if (selection?.capabilities.codegraph) {
        const result = await enableCodegraph(tui, targets, codegraph);
        codegraphStatus = result.status;
        codegraphHostLines = result.hostLines;
        for (const failure of result.failures) {
            failures.push(failure);
            process.stderr.write(`${failure}\n`);
        }
    }

    let contextModeStatus = uiText("setup.status.skipped");
    if (contextModeHosts.length === targets.length) {
        contextModeStatus = contextModeValue;
    }
    let contextModeHostLines: string[] = [];
    let contextModeRestartLines: string[] = [];
    if (selection?.capabilities.contextMode) {
        const result = await enableContextMode(tui, targets);
        contextModeStatus = result.status;
        contextModeHostLines = result.hostLines;
        contextModeRestartLines = result.restartLines;
        for (const failure of result.failures) {
            failures.push(failure);
            process.stderr.write(`${failure}\n`);
        }
    }

    let configStatus = uiText("setup.status.unchanged");
    if (selection && selection.configChanges.length > 0) {
        try {
            await tui.step(
                uiText("setup.config.applying"),
                uiText("setup.config.applied"),
                () => applyConfigChanges(selection.configChanges),
            );
            configStatus = uiText("setup.status.changedCount", {
                count: String(selection.configChanges.length),
            });
        } catch (error) {
            const message = setupErrorMessage(error);
            failures.push(`Config: ${message}`);
            configStatus = uiText("setup.status.failed");
            process.stderr.write(`Config: ${message}\n`);
        }
    }

    const finalCodex = probeCodexSecondVoice(REPO_ROOT, codexEnvironment);
    const hostRemediation: string[] = [];
    const hostLines = targets.map((host) => {
        let value = uiText("setup.status.failed");
        if (hostIntegration.get(host.name)) {
            if (host.name === "codex") {
                if (finalCodex.state === "ready") {
                    value = uiText("setup.status.ready");
                } else if (finalCodex.state === "auth-required") {
                    value = uiText("setup.status.signInRequired");
                } else {
                    value = uiText("setup.status.unavailable");
                }
            } else if (hostCliAvailable(host)) {
                value = uiText("setup.status.ready");
            } else {
                value = uiText("setup.status.cliNotDetected");
            }
        }
        if (!repair && hostIntegration.get(host.name) && value === uiText("setup.status.cliNotDetected")) {
            failures.push(`${host.displayName}: CLI not detected`);
            hostRemediation.push(uiText("setup.summary.hostCliMissing", {host: host.displayName}));
        }
        if (
            !repair
            && host.name === "codex"
            && hostIntegration.get(host.name)
            && finalCodex.state !== "ready"
            && finalCodex.state !== "auth-required"
            && !failures.some((failure) => failure.startsWith("Codex CLI:"))
        ) {
            failures.push(`${host.displayName}: CLI unavailable`);
        }
        return uiText("setup.summary.host", {host: host.displayName, value});
    });

    const summary: string[] = [];
    if (selection) {
        summary.push(uiText("setup.summary.profile", {
            value: uiText(`setup.profile.${selection.profile}`),
        }));
    }
    if (selection?.profile === "default") {
        for (const row of defaultStatusRows) {
            summary.push(uiText("setup.summary.setting", {
                label: row.label,
                value: row.value,
            }));
        }
    }
    summary.push(
        ...hostLines,
        ...hostRemediation,
        uiText("setup.summary.codex", {value: codexStatus}),
        uiText("setup.summary.chromium", {value: chromiumStatus}),
        uiText("setup.summary.codegraph", {value: codegraphStatus}),
        ...codegraphHostLines,
        uiText("setup.summary.contextMode", {value: contextModeStatus}),
        ...contextModeHostLines,
        ...contextModeRestartLines,
        uiText("setup.summary.config", {value: configStatus}),
        uiText("setup.summary.settings"),
    );
    if (
        targets.some((host) => host.name === "codex")
        && hostIntegration.get("codex")
    ) {
        summary.push(uiText("setup.summary.codexHooks"));
    }
    if (finalCodex.state === "auth-required" && selection?.capabilities.codex) {
        summary.push(uiText("setup.summary.codexLogin"));
    }
    if (tui.active) {
        tui.summary(summary);
    } else {
        process.stdout.write(`${summary.join("\n")}\n`);
    }
    let finishMessage = uiText("setup.complete");
    if (failures.length > 0) {
        finishMessage = uiText("setup.completeWithIssues");
    }
    tui.finish(finishMessage);
    if (failures.length > 0) {
        process.exitCode = 1;
    }
}

/**
 * 串行安装 ParaX 到选中的宿主并配置运行依赖
 * @param targets 选中的宿主
 * @param tui 安装向导界面
 * @param options 安装模式和计划
 */
async function installTargets(
    targets: readonly HostConfig[],
    tui: SetupTui,
    options: InstallTargetsOptions = {},
): Promise<void> {
    await withFileLockAsync(
        SETUP_TRANSACTION_TARGET,
        "parax setup",
        () => installTargetsUnlocked(targets, tui, options),
        SETUP_TRANSACTION_TIMEOUT_MS,
    );
}

/**
 * 解析逗号分隔的能力参数
 * @param value 参数原文
 * @returns 去重后的能力名称
 */
function parseSetupCapabilities(value: string): SetupCapability[] {
    if (value === "none") {
        return [];
    }
    const values = value.split(",").filter(Boolean);
    if (values.length === 0 || values.some((item) => !isSetupCapability(item))) {
        throw new Error("--with expects browser,codex,codegraph,context-mode or none");
    }
    return [...new Set(values)] as SetupCapability[];
}

/**
 * 生成交互能力选择所需的探测状态
 * @param targets 已选择的宿主
 * @returns Browser Codex Codegraph 和 Context Mode 当前可用性
 */
function setupCapabilityPromptState(targets: readonly HostConfig[]): {
    browserAvailable: boolean;
    browserVersion?: string;
    codexAvailable: boolean;
    codexVersion?: string;
    codegraphAvailable: boolean;
    codegraphVersion?: string;
    contextModeAvailable: boolean;
    contextModeVersion?: string;
} {
    const chromium = probeBrowserChromiumDetailed(REPO_ROOT);
    const codex = probeCodexSecondVoice(REPO_ROOT, codexRuntimeEnvironment());
    const codegraph = probeCodegraphCliSetup();
    const contextModeStatuses = targets.map((host) =>
        probeContextModeHost(setupContextModeHost(host), process.cwd()));
    const contextModeAvailable = contextModeStatuses.some((status) =>
        status.installed && status.enabled);
    const contextModeVersions = [...new Set(contextModeStatuses
        .map(({version}) => version)
        .filter(Boolean))];
    const codexAvailable = codex.state === "ready" || codex.state === "auth-required";
    return {
        browserAvailable: chromium.ok,
        browserVersion: chromium.ok ? `Playwright ${PLAYWRIGHT_VERSION}` : undefined,
        codexAvailable,
        codexVersion: codexAvailable ? codex.version : undefined,
        codegraphAvailable: codegraph.cliAvailable,
        codegraphVersion: codegraph.cliAvailable ? codegraph.version : undefined,
        contextModeAvailable,
        contextModeVersion: contextModeAvailable
            ? contextModeVersions.join(", ") || uiText("setup.status.ready")
            : undefined,
    };
}

/**
 * 取得最终安装方案和 Custom 配置变更
 * @param targets 已选择的宿主
 * @param tui 安装向导界面
 * @param explicitProfile 命令行指定的方案
 * @param explicitCapabilities 命令行指定的能力
 * @returns 已确认的安装计划或取消标记
 */
async function resolveSetupSelection(
    targets: readonly HostConfig[],
    tui: SetupTui,
    explicitProfile: SetupProfile | null,
    explicitCapabilities: SetupCapability[] | null,
): Promise<SetupSelection | null> {
    let profile = explicitProfile;
    if (profile === null) {
        if (tui.active) {
            profile = await promptForSetupProfile();
        } else {
            profile = "default";
        }
    }
    if (profile === null) {
        return null;
    }
    const hostNames = targets.map(({name}) => name);
    let selected = explicitCapabilities;
    if (selected === null) {
        if (profile === "custom" && !tui.active) {
            throw new Error("non-interactive Custom setup requires --with <capabilities|none>");
        }
        if (tui.active) {
            selected = await promptForSetupCapabilities(
                hostNames,
                profile,
                setupCapabilityPromptState(targets),
            );
        } else {
            selected = [];
        }
    }
    if (selected === null) {
        return null;
    }

    const capabilities = createSetupCapabilityPlan(hostNames, profile, selected);
    if (profile === "default") {
        return {profile, capabilities, configChanges: [], configSpecs: []};
    }

    let configSpecs: InteractiveConfigSpec[] = [];
    let configChanges: InteractiveConfigChange[] | null = [];
    if (tui.active) {
        configSpecs = currentInteractiveConfigSpecs();
        configChanges = await promptForConfigChanges(
            configSpecs,
            undefined,
            {confirm: false},
        );
    }
    if (configChanges === null) {
        return null;
    }
    const enabled = Object.entries(capabilities)
        .filter(([, value]) => value)
        .map(([name]) => uiText(
            `setup.capability.${name === "contextMode" ? "context-mode" : name}`,
        ));
    let enabledValue = uiText("setup.status.none");
    if (enabled.length > 0) {
        enabledValue = enabled.join(", ");
    }
    let configPreview = [uiText("setup.preview.configNone")];
    if (configChanges.length > 0) {
        configPreview = formatConfigChanges(configChanges, configSpecs);
    }
    const preview = [
        uiText("setup.preview.profile", {value: uiText(`setup.profile.${profile}`)}),
        uiText("setup.preview.hosts", {
            value: targets.map(({displayName}) => displayName).join(", "),
        }),
        uiText("setup.preview.capabilities", {
            value: enabledValue,
        }),
        ...configPreview,
    ];
    const resolved = {profile, capabilities, configChanges, configSpecs};
    if (!tui.active) {
        return resolved;
    }
    const confirmed = await confirmSetupPlan(preview);
    if (confirmed) {
        return resolved;
    }
    return null;
}

/**
 * 解析安装参数并执行对应安装流程
 * @returns 安装流程完成后的 Promise
 */
async function main(): Promise<void> {
    const argv = process.argv.slice(2);
    if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
        process.stdout.write(`${SETUP_USAGE}\n`);
        return;
    }
    if (!existsSync(SKILLS_DIR)) {
        console.error(`skills/ not found at ${SKILLS_DIR} — reinstall the parax npm package`);
        process.exit(1);
    }

    const errors = validateAllConfigs(ALL_HOST_CONFIGS);
    if (errors.length > 0) {
        for (const error of errors) {
            console.error(`host-config: ${error}`);
        }
        process.exit(1);
    }

    let hostArg: string | null = null;
    let hostWasExplicit = false;
    let repair = false;
    let profileArg: SetupProfile | null = null;
    let capabilityArg: SetupCapability[] | null = null;
    for (let index = 0; index < argv.length; index++) {
        const arg = argv[index];
        if (arg === "--host") {
            hostArg = argv[++index] ?? "";
            hostWasExplicit = true;
        } else if (arg?.startsWith("--host=")) {
            hostArg = arg.slice("--host=".length);
            hostWasExplicit = true;
        } else if (arg === "--default" || arg === "--custom") {
            const profile = arg.slice(2);
            if (!isSetupProfile(profile)) {
                throw new Error(`invalid setup profile ${profile}`);
            }
            if (profileArg && profileArg !== profile) {
                throw new Error("--default and --custom cannot be combined");
            }
            profileArg = profile;
        } else if (arg === "--with") {
            capabilityArg = parseSetupCapabilities(argv[++index] ?? "");
        } else if (arg?.startsWith("--with=")) {
            capabilityArg = parseSetupCapabilities(arg.slice("--with=".length));
        } else if (arg === "--repair") {
            repair = true;
        } else if (arg === "-q" || arg === "--quiet") {
            QUIET = true;
        } else {
            console.error(`parax setup: unknown argument '${arg}'`);
            process.exit(2);
        }
    }

    if (capabilityArg !== null && profileArg !== "custom") {
        throw new Error("--with requires --custom");
    }
    if (repair && (hostWasExplicit || profileArg !== null || capabilityArg !== null)) {
        throw new Error("--repair cannot be combined with --host, --default, --custom, or --with");
    }

    const tui = createSetupTui(QUIET);
    TUI_ACTIVE = tui.active;
    tui.start();

    if (repair) {
        const targets = ALL_HOST_CONFIGS.filter(hasOwnedHostInstallation);
        if (targets.length === 0) {
            throw new Error("no parax-owned host installation found; run `parax setup --host <host>` first");
        }
        await installTargets(targets, tui, {repair: true});
        return;
    }

    let targets: HostConfig[];
    if (hostArg === null) {
        if (!process.stdin.isTTY || !process.stdout.isTTY) {
            throw new Error(
                "interactive setup needs a terminal; pass --host claude|codex|both|auto",
            );
        }
        const options = ALL_HOST_CONFIGS.map((config) => ({
            name: config.name,
            label: config.displayName,
            available: hostCliAvailable(config),
        }));
        const selected = await promptForHosts(options, ["claude"]);
        if (selected === null) {
            return;
        }
        targets = selected.map(getHostConfig);
    } else if (hostArg === "auto") {
        targets = ALL_HOST_CONFIGS.filter(hostCliAvailable);
        if (targets.length === 0) {
            throw new Error("--host auto found no supported host CLI; choose --host claude, codex, or both");
        }
    } else if (hostArg === "both") {
        targets = [getHostConfig("claude"), getHostConfig("codex")];
    } else {
        targets = [getHostConfig(resolveHostArg(hostArg))];
    }

    const selection = await resolveSetupSelection(targets, tui, profileArg, capabilityArg);
    if (selection === null) {
        return;
    }
    await installTargets(targets, tui, {selection});
}

if (import.meta.main) {
    try {
        await main();
    } catch (error) {
        console.error(`parax setup failed: ${(error as Error).message}`);
        process.exit(1);
    }
}
