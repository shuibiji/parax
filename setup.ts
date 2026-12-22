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
import {delimiter, dirname, isAbsolute, join, relative, resolve, sep} from "node:path";
import {withFileLock, withFileLockAsync, writeFileAtomic} from "./lib/atomic-file.ts";
import {ensureBrowserChromium} from "./lib/browser/browser-chromium.ts";
import {
    agyPluginRoot,
    assertAgyPluginAvailable,
    DEFAULT_RELEASE_BASE_URL,
    readRuntimeOwnership,
    releaseBaseUrl,
    isOwnedRuntime,
    isOwnedRuntimeRoot,
    pathEntryExists,
    readParaxPackageName,
    RUNTIME_OWNERSHIP_FILE,
    runtimeRoot,
    writeRuntimeOwnership,
    type RuntimeInstallation,
} from "./lib/platform/ownership.ts";
import {validateAllConfigs, type HostConfig} from "./scripts/host-config.ts";
import {ALL_MODEL_NAMES, resolveModel, type Model} from "./scripts/models.ts";
import {ALL_HOST_CONFIGS, getHostConfig, resolveHostArg} from "./hosts";
import {codexSkillsRoot, hostConfigRoot} from "./lib/platform/skill-routing-files.ts";
import {externalSkillName, generatedSkillName} from "./scripts/host-docs.ts";
import {
    installCodexHooks,
} from "./lib/platform/codex-hooks.ts";
import {
    codexMarketplaceRoot,
    codexPluginId,
    codexPluginPaths,
    legacyCodexPluginIdentity,
    legacyCodexRuntimeRoot,
    listCodexMarketplaces,
    listInstalledCodexPlugins,
    marketplaceMatches,
    pluginMatches,
    removeCodexPlugin,
} from "./lib/platform/codex-plugin.ts";
import {stopAllClaudeRecoveryWorkers} from "./lib/recovery/claude-recovery.ts";

// ParaX 包根目录
const REPO_ROOT = import.meta.dirname!;
// 生成技能目录
const SKILLS_DIR = join(REPO_ROOT, "skills");
// 当前 ParaX 包版本
const PACKAGE_VERSION = JSON.parse(
    readFileSync(join(REPO_ROOT, "package.json"), "utf8"),
).version as string;
// Claude 宿主配置
const CLAUDE_HOST = getHostConfig("claude");
// Claude 持久运行时根目录
const CLAUDE_RUNTIME_ROOT = join(homedir(), CLAUDE_HOST.globalRoot);
// 只为本次选中的宿主解析写入路径
let CLAUDE_SKILLS_DIR: string;
let CLAUDE_PLUGIN_ROOT: string;
let CLAUDE_SETTINGS: string;
let CODEX_HOME: string;
// Claude 插件规范源目录
const CLAUDE_CANONICAL_PLUGIN_ROOT = join(CLAUDE_RUNTIME_ROOT, "claude-plugin");
// 旧版 Codex marketplace 运行时目录
const LEGACY_CODEX_RUNTIME_ROOT = legacyCodexRuntimeRoot();
// 旧版 Codex marketplace 插件身份
const LEGACY_CODEX_PLUGIN_IDENTITY = legacyCodexPluginIdentity(PACKAGE_VERSION);
// Setup 安装事务的锁定目标
const SETUP_TRANSACTION_TARGET = join(homedir(), ".parax", "setup");
// 完整 Setup 安装事务的等待上限
const SETUP_TRANSACTION_TIMEOUT_MS = 30 * 60_000;
// Setup 命令帮助文本
const SETUP_USAGE = [
    "Usage: parax setup [--host claude|codex|agy|both|all|auto] [--model <model>] [--quiet]",
    "       parax setup --repair [--model <model>] [--quiet]",
    "",
    "  --host <host>  install one host, Claude and Codex (both), all three, or detected hosts (auto)",
    "  --model <name> model rules for the Codex skills in this setup only",
    "  --repair       repair every existing parax-owned host installation",
    "  --allow-downgrade  allow installing an older version",
    "  --quiet        suppress setup progress",
    "  -h, --help     show this help and exit",
].join("\n");

/**
 * 读取并核验当前安装来源
 * @returns 经过校验的安装来源
 */
function runtimeInstallation(): RuntimeInstallation | null {
    const method = process.env["PARAX_INSTALL_METHOD"];
    const source = process.env["PARAX_INSTALL_SOURCE"];
    if (method === "release") {
        return {method, baseUrl: releaseBaseUrl(source ?? DEFAULT_RELEASE_BASE_URL)};
    }
    const checkout = existsSync(join(REPO_ROOT, ".git"));
    if (method === "git" || (method === undefined && checkout)) {
        if (!checkout || (method === "git" && resolve(source ?? REPO_ROOT) !== resolve(REPO_ROOT))) {
            throw new Error("Git installation source does not match the parax checkout");
        }
        return {method: "git", source: resolve(REPO_ROOT)};
    }
    if (method !== undefined) {
        throw new Error(`unsupported PARAX_INSTALL_METHOD '${method}'`);
    }
    return null;
}

/**
 * 在归档中重跑 Setup 时，优先沿用目的宿主的发布基址
 * @param target 本次写入的宿主
 */
function installationForHost(target: HostConfig): RuntimeInstallation {
    if (INSTALLATION) {
        return INSTALLATION;
    }
    for (const host of [target, ...ALL_HOST_CONFIGS.filter(candidate => candidate !== target)]) {
        const roots = host.name === "codex" ? [runtimeRoot(host), LEGACY_CODEX_RUNTIME_ROOT] : [runtimeRoot(host)];
        for (const root of roots) {
            const marker = readRuntimeOwnership(root);
            if (marker?.host === host.name && marker.installation.method === "release") {
                return marker.installation;
            }
        }
    }
    return {method: "release", baseUrl: DEFAULT_RELEASE_BASE_URL};
}

// 本次 Setup 的安装来源和降级授权
let INSTALLATION: RuntimeInstallation | null;
let allowDowngrade = false;
// auto 模式用于识别 Windows 盘命令的工具
let wslpath: string | null = null;

// Claude Hook 事件条目
interface HookEntry {
    matcher?: string;
    hooks?: Array<{command?: unknown}>;
    [key: string]: unknown;
}
// Claude 设置中参与迁移的字段
interface ClaudeSettings {
    hooks?: Record<string, HookEntry[]>;
    [key: string]: unknown;
}

// 是否隐藏非交互进度
let QUIET = false;
// 这次 Codex 技能按哪个模型类别生成，以及类别从哪来
let CODEX_MODEL: CodexModelChoice = {model: "gpt", source: "default"};

/**
 * Codex 安装选定的模型类别和来源
 */
interface CodexModelChoice {
    model: Model;
    source: "flag" | "config" | "default";
}

/**
 * 把配置或环境里的控制字符换成空格，防止伪造输出
 * @param text 来自配置或环境的文字
 * @returns 可以安全显示的文字
 */
function printable(text: string): string {
    return text.replace(/[\x00-\x1f\x7f]/g, " ");
}

/**
 * 确定这次 Codex 安装使用的模型类别
 * @param modelArg 安装命令上的 --model 值
 * @returns 模型类别和来源
 */
function selectCodexModel(modelArg: string | null): CodexModelChoice {
    if (modelArg !== null) {
        const model = resolveModel(modelArg);
        if (!model) {
            throw new Error(`unknown model '${printable(modelArg)}'. Use ${ALL_MODEL_NAMES.join(", ")} or a family variant.`);
        }
        return {model, source: "flag"};
    }
    const fallback: CodexModelChoice = {model: "gpt", source: "default"};
    /**
     * 提示配置问题后按默认类别生成
     * @param reason 提示原因
     * @returns 默认类别
     */
    const warn = (reason: string): CodexModelChoice => {
        console.error(`parax setup: ${reason}; Codex skills use the gpt model rules.`);
        return fallback;
    };
    const home = process.env["CODEX_HOME"]?.trim();
    if (home !== undefined && !isAbsolute(home)) {
        return warn(`CODEX_HOME '${printable(home)}' is not an absolute path`);
    }
    const configPath = join(hostConfigRoot("codex"), "config.toml");
    let text: string;
    try {
        text = readFileSync(configPath, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return fallback;
        }
        return warn(`cannot read ${printable(configPath)}: ${printable((error as Error).message)}`);
    }
    let config: Record<string, unknown>;
    try {
        config = Bun.TOML.parse(text) as Record<string, unknown>;
    } catch (error) {
        return warn(`${printable(configPath)} is not valid TOML: ${printable((error as Error).message)}`);
    }
    if (!Object.hasOwn(config, "model")) {
        return fallback;
    }
    const value = config["model"];
    if (typeof value !== "string") {
        return warn(`model in ${printable(configPath)} is not text`);
    }
    const model = resolveModel(value);
    if (!model) {
        return warn(`model '${printable(value)}' in ${printable(configPath)} is not a known model`);
    }
    const name = value.trim();
    if (name !== "gpt-5.6-sol" && name.startsWith("gpt-5.6-sol")) {
        console.error(`parax setup: model '${printable(name)}' uses the gpt model rules; the gpt-5.6-sol rules require the exact name gpt-5.6-sol.`);
    }
    return {model, source: "config"};
}

/**
 * 输出非交互安装进度
 * @param msg 进度文字
 */
function log(msg: string): void {
    if (!QUIET) {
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
    // Skill 直接调用运行时升级脚本时也要使用安装器的版本目录
    const installRoot = dirname(dirname(REPO_ROOT));
    if (process.platform !== "win32" && INSTALLATION?.method !== "git" && REPO_ROOT === join(installRoot, "releases", PACKAGE_VERSION)) {
        writeFileAtomic(join(targetRoot, "bin", ".parax-install-root"), installRoot);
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
    if (host.name === "codex" && isOwnedRuntimeRoot(LEGACY_CODEX_RUNTIME_ROOT, "codex")) {
        roots.push(LEGACY_CODEX_RUNTIME_ROOT);
    }
    const versions: string[] = [];
    for (const root of roots) {
        for (const path of [
            join(root, "package.json"),
            join(root, RUNTIME_OWNERSHIP_FILE),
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
        || (host.name === "codex" && isOwnedRuntimeRoot(LEGACY_CODEX_RUNTIME_ROOT, "codex"));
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
    if (!allowDowngrade && hasOwnedHostInstallation(host)) {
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
    return readdirSync(SKILLS_DIR, {withFileTypes: true})
        .filter((entry) => {
            const name = entry.name;
            return entry.isDirectory()
                && !name.startsWith(".")
                && !skip.has(name)
                && existsSync(join(SKILLS_DIR, name, "SKILL.md.tmpl"));
        })
        .map((entry) => ({
            name: entry.name,
            externalName: generatedSkillName(entry.name, host),
        }));
}

/**
 * 为指定宿主优先选用原生命令，保留子进程需要的其他搜索目录
 * @param command 宿主命令
 * @param env 子进程环境
 */
function hostEnvironment(command: string, env = process.env): NodeJS.ProcessEnv | null {
    if (!wslpath) {
        return env;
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
 * 检查宿主命令是否可用
 * @param command 宿主命令
 */
function cliOnPath(command: string): boolean {
    return wslpath ? hostEnvironment(command) !== null : Bun.which(command) !== null;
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
        return isOwnedRuntime(CLAUDE_HOST) && source.startsWith(`${canonical}${sep}`);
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
            && (source === canonical || source.startsWith(`${canonical}${sep}`));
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
    if (host.name === "agy") {
        assertAgyPluginAvailable();
        return;
    }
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

    const hostSkills = codexSkillsRoot(CODEX_HOME);
    if (cliOnPath("codex")) {
        const legacyPaths = codexPluginPaths(
            LEGACY_CODEX_RUNTIME_ROOT,
            LEGACY_CODEX_PLUGIN_IDENTITY,
        );
        const marketplace = listCodexMarketplaces(REPO_ROOT, hostEnvironment("codex")!)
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
        const plugin = listInstalledCodexPlugins(
            REPO_ROOT,
            hostEnvironment("codex")!,
            LEGACY_CODEX_PLUGIN_IDENTITY.marketplace,
        ).find((row) => row.pluginId === pluginId);
        if (plugin && !pluginMatches(plugin, legacyPaths, LEGACY_CODEX_PLUGIN_IDENTITY)) {
            throw new Error(`refusing to replace foreign Codex plugin ${pluginId}`);
        }
    }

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
 * @param runtimeDir 持久运行时根目录
 * @returns 保留原始 Skill 名称的安装内容
 */
export function rewriteClaudeSkill(
    source: string,
    runtimeDir = CLAUDE_RUNTIME_ROOT,
): string {
    return source.split("${PARAX_ROOT}").join(runtimeDir);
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
        throw new Error("package.json must contain a valid version");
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
        JSON.stringify(JSON.parse(readFileSync(join(REPO_ROOT, "hooks", "claude", "hooks.json"), "utf8"),
            (_key, value) => typeof value === "string" ? value.replaceAll("${PARAX_ROOT}", () => CLAUDE_RUNTIME_ROOT) : value), null, 2) + "\n",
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
        const command = new RegExp(`^["']?${RegExp.escape(CLAUDE_RUNTIME_ROOT)}["']?/hosts/claude/hooks/`);
        let changed = false;
        for (const event of Object.keys(hooks)) {
            const entries = hooks[event] ?? [];
            hooks[event] = entries.filter((entry) => {
                if (!entry?.hooks?.length) {
                    return true;
                }
                const before = entry.hooks.length;
                entry.hooks = entry.hooks.filter(hook => typeof hook.command !== "string" || !command.test(hook.command));
                changed ||= entry.hooks.length !== before;
                return entry.hooks.length > 0;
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
    const installation = installationForHost(host);
    const recovery = stopAllClaudeRecoveryWorkers();
    if (recovery.refused > 0 || recovery.stale > 0) {
        throw new Error(
            "Claude recovery workers could not be stopped safely "
            + `(refused: ${recovery.refused}, stale: ${recovery.stale})`,
        );
    }
    if (isOwnedRuntime(host)) {
        // 先写 ownership marker，再覆盖可能作为所有权证据的 bin 链，避免复制中途失去证明
        writeRuntimeOwnership(host, REPO_ROOT, installation);
    }
    mkdirSync(CLAUDE_RUNTIME_ROOT, {recursive: true});
    copyHostRuntimeAssets(host, CLAUDE_RUNTIME_ROOT);
    copyRuntimeDependencies(CLAUDE_RUNTIME_ROOT);
    const installed = installClaudeSkills();
    removeLegacyClaudeHooks();
    writeRuntimeOwnership(host, REPO_ROOT, installation);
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
 * 构建并安装 Codex 技能或 AGY 插件及其运行时
 * @param host 目标宿主配置
 */
function installGeneratedHost(host: HostConfig): void {
    const installation = installationForHost(host);
    const root = runtimeRoot(host);
    const agy = host.name === "agy";
    const hostSkills = agy ? join(agyPluginRoot(), "skills") : codexSkillsRoot(CODEX_HOME);
    const buildRoot = mkdtempSync(join(tmpdir(), `parax-${host.name}-build-`));
    try {
        log(`parax: building ${host.name} skills...`);
        const build = spawnSync(process.execPath, [join(REPO_ROOT, "scripts", "gen-skill-docs.ts"), "--model", agy ? host.defaultModel : CODEX_MODEL.model], {
            cwd: REPO_ROOT,
            env: {
                ...process.env,
                PARAX_GENERATED_ROOT: buildRoot,
                PARAX_HOST: host.name,
                ...(agy ? {
                    PARAX_AGY_INSTALL_RUNTIME_ROOT: root,
                    PARAX_AGY_INSTALL_SKILLS_ROOT: hostSkills,
                } : {PARAX_CODEX_INSTALL_SKILLS_ROOT: hostSkills}),
            },
            encoding: "utf8",
            stdio: QUIET ? ["ignore", "pipe", "pipe"] : "inherit",
        });
        if (build.status !== 0) {
            let details = "";
            if (build.stderr?.trim()) {
                details = `\n${build.stderr.trim()}`;
            }
            throw new Error(`${host.name} build exited ${build.status ?? "unknown"}${details}`);
        }
        if (build.stderr) {
            process.stderr.write(build.stderr);
        }
        if (isOwnedRuntime(host)) {
            // 复制运行时前先保留所有权证据
            writeRuntimeOwnership(host, REPO_ROOT, installation);
        }

        mkdirSync(root, {recursive: true});
        copyHostRuntimeAssets(host, root);
        copyRuntimeDependencies(root);
        writeRuntimeOwnership(host, REPO_ROOT, installation);

        const generated = join(buildRoot, host.hostSubdir);
        if (agy) {
            const plugin = agyPluginRoot();
            copyFileSync(join(root, RUNTIME_OWNERSHIP_FILE), join(generated, RUNTIME_OWNERSHIP_FILE));
            copyForce(generated, plugin);
            log(`parax: installed AGY plugin at ${plugin}`);
            log(`  runtime root: ${root}`);
            return;
        }
        const generatedDir = join(generated, "skills");
        const canonicalRoot = join(root, "codex-skills");
        rmSync(canonicalRoot, {recursive: true, force: true});
        mkdirSync(canonicalRoot, {recursive: true});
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
            const generatedSkill = join(generatedDir, externalName);
            if (!existsSync(join(generatedSkill, "SKILL.md"))) {
                continue;
            }
            const canonical = join(canonicalRoot, externalName);
            copyForce(generatedSkill, canonical);
            linkOwnedCodexSkill(canonical, join(hostSkills, externalName), host);
            linked++;
        }

        let removeLegacy = resolve(LEGACY_CODEX_RUNTIME_ROOT) !== resolve(root)
            && isOwnedRuntimeRoot(LEGACY_CODEX_RUNTIME_ROOT, "codex");
        if (cliOnPath("codex")) {
            const removed = removeCodexPlugin(
                LEGACY_CODEX_RUNTIME_ROOT,
                LEGACY_CODEX_PLUGIN_IDENTITY,
                REPO_ROOT,
                hostEnvironment("codex")!,
            );
            if (removed.foreignRegistration) {
                throw new Error("refusing to remove a foreign Codex plugin registration");
            }
        } else if (removeLegacy && existsSync(codexMarketplaceRoot(LEGACY_CODEX_RUNTIME_ROOT))) {
            removeLegacy = false;
            console.warn(`Preserved legacy Codex runtime at ${LEGACY_CODEX_RUNTIME_ROOT}: `
                + "Codex CLI is unavailable to remove plugin registrations. Install Codex and run parax setup --repair.");
        }
        if (removeLegacy) {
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
    } else {
        installGeneratedHost(host);
    }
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
 * 在同一安装事务中准备浏览器并写入所选宿主
 * @param targets 待安装的宿主
 * @param repair 是否离线修复已有安装
 */
async function installTargets(targets: readonly HostConfig[], repair: boolean): Promise<void> {
    if (targets.includes(CLAUDE_HOST)) {
        const root = hostConfigRoot("claude");
        CLAUDE_SKILLS_DIR = join(root, "skills");
        CLAUDE_PLUGIN_ROOT = join(CLAUDE_SKILLS_DIR, "parax");
        CLAUDE_SETTINGS = join(root, "settings.json");
    }
    if (targets.some(host => host.name === "codex")) {
        CODEX_HOME = hostConfigRoot("codex");
    }
    await withFileLockAsync(SETUP_TRANSACTION_TARGET, "parax setup", async () => {
        const chromium = repair ? "skipped" : ensureBrowserChromium(REPO_ROOT);
        console.log(`Playwright Chromium: ${chromium}`);
        for (const host of targets) {
            try {
                assertRuntimeAvailable(host);
                assertSkillsAvailable(host);
                installFor(host);
            } catch (error) {
                console.error(`${host.displayName}: ${(error as Error).message}`);
                process.exitCode = 1;
                continue;
            }
            if (hostCliAvailable(host)) {
                console.log(`${host.displayName}: ready`);
            } else {
                console.log(`${host.displayName}: integration installed; host CLI not detected`);
                console.log(`Next step: install ${host.cliCommand} manually.`);
            }
            if (host.name === "codex") {
                console.log("Codex safety Hooks: open /hooks to review and trust the ParaX definitions");
                const config = printable(join(CODEX_HOME, "config.toml"));
                let source = "default";
                if (CODEX_MODEL.source === "config") {
                    source = `from ${config}`;
                } else if (CODEX_MODEL.source === "flag") {
                    source = "from --model";
                }
                console.log(`Codex skill model: ${CODEX_MODEL.model} (${source}); after changing the Codex model, run parax setup --repair`);
                if (CODEX_MODEL.source === "flag") {
                    console.log(`--model applies to this setup only; to keep it, set model in ${config}`);
                }
            }
        }
        console.log("Settings: parax config");
    }, SETUP_TRANSACTION_TIMEOUT_MS);
}

/**
 * 这次安装包括 Codex 时选定模型类别，不包括时拒绝 --model
 * @param targets 这次要安装的宿主
 * @param modelArg 安装命令上的 --model 值
 */
function chooseCodexModel(targets: readonly HostConfig[], modelArg: string | null): void {
    if (!targets.some((host) => host.name === "codex")) {
        if (modelArg !== null) {
            throw new Error("--model is only allowed when this setup installs Codex");
        }
        return;
    }
    CODEX_MODEL = selectCodexModel(modelArg);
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
    INSTALLATION = runtimeInstallation();
    if (!existsSync(SKILLS_DIR)) {
        console.error(`skills/ not found at ${SKILLS_DIR} — reinstall ParaX`);
        process.exit(1);
    }

    const errors = validateAllConfigs(ALL_HOST_CONFIGS);
    if (errors.length > 0) {
        for (const error of errors) {
            console.error(`host-config: ${error}`);
        }
        process.exit(1);
    }

    let hostArg = "auto";
    let hostWasExplicit = false;
    let repair = false;
    let modelArg: string | null = null;
    for (let index = 0; index < argv.length; index++) {
        const arg = argv[index];
        if (arg === "--host") {
            hostArg = argv[++index] ?? "";
            hostWasExplicit = true;
        } else if (arg?.startsWith("--host=")) {
            hostArg = arg.slice("--host=".length);
            hostWasExplicit = true;
        } else if (arg === "--model" || arg?.startsWith("--model=")) {
            modelArg = arg === "--model" ? argv[++index] ?? "" : arg.slice("--model=".length);
            if (!modelArg) {
                throw new Error("--model requires a value");
            }
        } else if (arg === "--allow-downgrade") {
            allowDowngrade = true;
        } else if (arg === "--repair") {
            repair = true;
        } else if (arg === "-q" || arg === "--quiet") {
            QUIET = true;
        } else {
            console.error(`parax setup: unknown argument '${arg}'`);
            process.exit(2);
        }
    }

    if (repair && hostWasExplicit) {
        throw new Error("--repair cannot be combined with --host");
    }

    if (repair) {
        const targets = ALL_HOST_CONFIGS.filter(hasOwnedHostInstallation);
        if (targets.length === 0) {
            throw new Error("no parax-owned host installation found; run `parax setup --host <host>` first");
        }
        chooseCodexModel(targets, modelArg);
        await installTargets(targets, true);
        return;
    }

    let targets: HostConfig[];
    if (hostArg === "auto") {
        wslpath = process.platform === "linux" ? Bun.which("wslpath") : null;
        targets = ALL_HOST_CONFIGS.filter(hostCliAvailable);
        if (targets.length === 0) {
            throw new Error("--host auto found no supported host CLI; choose --host claude, codex, agy, both, or all");
        }
    } else if (hostArg === "all") {
        targets = ALL_HOST_CONFIGS;
    } else if (hostArg === "both") {
        targets = [getHostConfig("claude"), getHostConfig("codex")];
    } else {
        targets = [getHostConfig(resolveHostArg(hostArg))];
    }

    chooseCodexModel(targets, modelArg);
    await installTargets(targets, false);
}

if (import.meta.main) {
    try {
        await main();
    } catch (error) {
        console.error(`parax setup failed: ${(error as Error).message}`);
        process.exit(1);
    }
}
