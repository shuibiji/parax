#!/usr/bin/env bun
/**
 * @fileoverview 安全卸载 ParaX 自管运行时与集成
 */
import {cancel, confirm, intro, isCancel, note, outro} from "@clack/prompts";
import {
    copyFileSync,
    existsSync,
    lstatSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
    rmdirSync,
    unlinkSync,
} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from "node:path";

import {ALL_HOST_CONFIGS, getHostConfig} from "../hosts";
import {paraxDbPath} from "../lib/db/connection.ts";
import {paraxStateRoot} from "../lib/config/settings.ts";
import {isProcessAlive} from "../lib/platform/process.ts";
import {codexSkillsRoot, hostConfigRoot} from "../lib/platform/skill-routing-files.ts";
import {stopBrowserDaemon} from "../lib/browser/browser-daemon-client.ts";
import {
    browserPaths,
    readBrowserState,
    removeBrowserState,
    verifyBrowserProcessIdentity,
} from "../lib/browser/browser-state.ts";
import {stopDesignDaemon} from "../lib/design/design-daemon-client.ts";
import {
    inspectClaudeRecovery,
    recoveryPaths,
    stopAllClaudeRecoveryWorkers,
} from "../lib/recovery/claude-recovery.ts";
import {
    designDaemonPaths,
    readDesignDaemonState,
    verifyDesignDaemonIdentity,
} from "../lib/design/design-daemon-state.ts";
import {
    inspectCodexHooks,
    isOwnedCodexSkill,
    removeCodexHooks,
} from "../lib/platform/codex-hooks.ts";
import {
    codexMarketplaceRoot,
    codexPluginId,
    legacyCodexPluginIdentity,
    legacyCodexRuntimeRoot,
    removeCodexPlugin,
} from "../lib/platform/codex-plugin.ts";
import {withFileLock, writeFileAtomic} from "../lib/file-write.ts";
import {
    agyPluginRoot,
    countOwnedClaudeHooks,
    CURRENT_VERSION_FILE,
    DEFAULT_INSTALL_ROOT,
    stripOwnedClaudeHooks,
    pathEntryExists,
    runtimeRoot,
    type ClaudeSettings,
    HOST_DIR,
    hostEnvironment,
    isLegacyParaxSkill,
    linkedSource,
    PARAX_PACKAGE_NAME,
    readRuntimeOwnership,
    UPDATE_STATE_FILES,
} from "../lib/platform/host-install.ts";
import {VERSION_PATTERN} from "../lib/services/version.ts";
import {validateAllConfigs} from "../scripts/host-config.ts";

// 当前 ParaX 包根目录
const ROOT = join(import.meta.dir, "..");
// 当前 ParaX 包版本
const PACKAGE_VERSION = (JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
) as {version: string}).version;
// 卸载命令接受的参数闭集
const UNINSTALL_FLAGS = ["--force", "--keep-state", "--help", "-h"] as const;
// 当前用户主目录
const HOME = homedir();
// Claude 自管运行时目录
const CLAUDE_RUNTIME = runtimeRoot(getHostConfig("claude"));
// Codex 自管运行时目录
const CODEX_RUNTIME = runtimeRoot(getHostConfig("codex"));
// AGY 自管运行时目录
const AGY_RUNTIME = runtimeRoot(getHostConfig("agy"));
// 三家共用的父目录只在卸载后判空清理
const RUNTIMES_PARENT = dirname(CLAUDE_RUNTIME);
// 旧版 Codex 递归运行时目录
const LEGACY_CODEX_RUNTIME = legacyCodexRuntimeRoot(HOME);
// 旧版 Codex 插件身份
const LEGACY_CODEX_PLUGIN_IDENTITY = legacyCodexPluginIdentity(PACKAGE_VERSION);

/**
 * 描述待停止的已验证后台服务
 */
interface DaemonShutdown {
    label: string;
    stateFile: string;
    /**
     * 停止后台服务
     *
     * @returns 停止操作完成后的 Promise
     */
    stop(): Promise<void>;
    removeState?(): void;
}

/**
 * 判断 Claude 技能链接是否指向当前自管运行时
 *
 * @param path 技能链接路径
 * @returns 是否属于当前 Claude 运行时
 */
function isCurrentClaudeSkill(path: string): boolean {
    const source = linkedSource(path);
    const plugin = join(CLAUDE_RUNTIME, HOST_DIR.CLAUDE_PLUGIN);
    const legacySkills = join(CLAUDE_RUNTIME, HOST_DIR.CLAUDE_SKILLS);
    return source !== null
        && (
            source === plugin
            || source === legacySkills
            || source.startsWith(`${legacySkills}${sep}`)
        );
}

/**
 * 收集归 ParaX 所有的 Claude 技能路径
 * @param skillsDir Claude 技能目录
 * @param owned 当前运行时是否归 Claude 管理
 * @returns 可安全删除的 Claude 技能路径
 */
function ownedClaudeSkills(skillsDir: string, owned: boolean): string[] {
    if (!existsSync(skillsDir)) {
        return [];
    }
    return readdirSync(skillsDir)
        .filter((entry) => entry === "parax" || entry.startsWith("parax-"))
        .map((entry) => join(skillsDir, entry))
        .flatMap((path) => {
            if (owned && isCurrentClaudeSkill(path)) {
                return [path];
            }
            return isLegacyParaxSkill(path) ? [join(path, "SKILL.md")] : [];
        });
}

/**
 * 收集归 ParaX 所有的 Codex 技能路径
 * @param directory 生效的技能发现目录
 * @param canonical 自管运行时的技能目录
 * @returns 可安全删除的 Codex 技能路径
 */
function ownedCodexSkills(directory: string, canonical: string | null): string[] {
    if (!existsSync(directory)) {
        return [];
    }
    return readdirSync(directory)
        .filter((entry) => entry.startsWith("parax-"))
        .map((entry) => join(directory, entry))
        .filter(path => isOwnedCodexSkill(path, canonical));
}

/**
 * 统计归 ParaX 所有的 Claude 设置钩子
 * @param settingsPath Claude 设置文件路径
 * @returns 已识别钩子数量
 */
function ownedHookCount(settingsPath: string): number {
    if (!existsSync(settingsPath)) {
        return 0;
    }
    try {
        const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as ClaudeSettings;
        return countOwnedClaudeHooks(settings, CLAUDE_RUNTIME);
    } catch {
        return 0;
    }
}

/**
 * 从 Claude 设置中删除归 ParaX 所有的钩子
 * @param settingsPath Claude 设置文件路径
 * @returns 已删除钩子数量
 */
function removeOwnedHooks(settingsPath: string): number {
    if (!existsSync(settingsPath)) {
        return 0;
    }
    return withFileLock(settingsPath, "parax uninstall", () => {
        if (!existsSync(settingsPath)) {
            return 0;
        }
        const parsed = JSON.parse(readFileSync(settingsPath, "utf8")) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("settings root is not an object");
        }
        const settings = parsed as ClaudeSettings;
        const removed = stripOwnedClaudeHooks(settings, CLAUDE_RUNTIME, true);
        if (removed === 0) {
            return 0;
        }

        copyFileSync(settingsPath, `${settingsPath}.bak`);
        writeFileAtomic(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
        return removed;
    });
}

/**
 * 按路径名称判断包含关系，不展开软链
 * @param parent 父路径
 * @param child 待检查的子路径
 */
function lexicallyContains(parent: string, child: string): boolean {
    const path = relative(parent, child);
    return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/**
 * 按路径名称和现有目录的实际位置判断包含关系
 * @param parent 父路径
 * @param child 待检查的子路径
 */
function pathContains(parent: string, child: string): boolean {
    return lexicallyContains(parent, child) || (existsSync(parent) && existsSync(child)
        && lexicallyContains(realpathSync(parent), realpathSync(child)));
}

/**
 * 校验状态目录是否可由卸载器安全删除
 * @param stateDir ParaX 状态目录
 * @param protectedPaths 需要保留的目录
 */
function assertSafeStateRoot(stateDir: string, protectedPaths: string[]): void {
    const target = resolve(stateDir);
    const parent = dirname(target);
    const paraxNamed = /^\.?parax(?:$|[-_.])/.test(basename(target));
    if (
        !paraxNamed
        || dirname(parent) === parent
        || protectedPaths.some((path) => pathContains(target, path))
    ) {
        throw new Error(
            `unsafe PARAX_STATE_ROOT ${target}; use --keep-state and remove that path manually`,
        );
    }
}

/**
 * 判断路径是否指向普通文件
 *
 * @param path 待检查路径
 * @returns 路径是否为普通文件
 */
function regularFile(path: string): boolean {
    try {
        return lstatSync(path).isFile();
    } catch {
        return false;
    }
}

/**
 * 收集状态目录中身份已验证的后台服务
 * @param stateDir ParaX 状态目录
 * @returns 待停止的后台服务列表
 */
function collectDaemons(stateDir: string): DaemonShutdown[] {
    if (!existsSync(stateDir)) {
        return [];
    }
    const projects = join(stateDir, "projects");
    if (!regularDirectory(projects)) {
        return [];
    }

    // 只取文件名，扫描时沿用磁盘上的项目目录，不读取浏览器配置
    const browserFile = basename(browserPaths(stateDir, "project", stateDir).daemonFile);
    const designFile = basename(designDaemonPaths(stateDir, "project").stateFile);
    const daemons: DaemonShutdown[] = [];
    for (const entry of readdirSync(projects, {withFileTypes: true})) {
        if (!entry.isDirectory()) {
            continue;
        }
        const project = join(projects, entry.name);
        const browser = join(project, "browser");
        const worktrees = join(browser, "worktrees");
        const browserDirs = [browser];
        if (regularDirectory(worktrees)) {
            for (const tree of readdirSync(worktrees, {withFileTypes: true})) {
                if (tree.isDirectory()) {
                    browserDirs.push(join(worktrees, tree.name));
                }
            }
        }
        for (const dir of browserDirs) {
            const browserStateFile = join(dir, browserFile);
            if (!regularFile(browserStateFile)) {
                continue;
            }
            try {
                const state = readBrowserState(browserStateFile);
                if (state && verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
                    daemons.push({
                        label: `Browser daemon for ${entry.name}`,
                        stateFile: browserStateFile,
                        stop: () => stopBrowserDaemon(state, true),
                        removeState: () => removeBrowserState(browserStateFile, state),
                    });
                } else if (state && isProcessAlive(state.pid)) {
                    console.error(`  warning: skipped unverified Browser daemon state ${browserStateFile}`);
                }
            } catch (error) {
                console.error(`  warning: skipped Browser daemon state ${browserStateFile}: ${(error as Error).message}`);
            }
        }

        const designStateFile = join(project, designFile);
        if (regularFile(designStateFile)) {
            try {
                const state = readDesignDaemonState(designStateFile);
                if (state && verifyDesignDaemonIdentity(state.pid, state.cmdlineMarker)) {
                    daemons.push({
                        label: `Design daemon for ${entry.name}`,
                        stateFile: designStateFile,
                        /**
                         * 停止设计后台服务
                         *
                         * @returns 停止操作完成后的 Promise
                         */
                        async stop(): Promise<void> {
                            await stopDesignDaemon({
                                daemon: {
                                    pid: state.pid,
                                    port: state.port,
                                    version: state.version,
                                    stateFile: designStateFile,
                                    spawned: false,
                                },
                                force: true,
                            });
                        },
                    });
                } else if (state && isProcessAlive(state.pid)) {
                    console.error(`  warning: skipped unverified Design daemon state ${designStateFile}`);
                }
            } catch (error) {
                console.error(`  warning: skipped Design daemon state ${designStateFile}: ${(error as Error).message}`);
            }
        }
    }
    return daemons;
}

/**
 * 判断路径是否指向普通目录
 *
 * @param path 待检查路径
 * @returns 路径是否为普通目录
 */
function regularDirectory(path: string): boolean {
    try {
        return lstatSync(path).isDirectory();
    } catch {
        return false;
    }
}

/**
 * 依次停止已验证的后台服务
 *
 * @param daemons 待停止的后台服务
 * @returns 停机和清理是否全部成功
 */
async function stopDaemons(daemons: readonly DaemonShutdown[]): Promise<boolean> {
    let stopped = 0;
    let failed = 0;
    for (const daemon of daemons) {
        let action = "stop";
        try {
            await daemon.stop();
            stopped++;
            action = "clean up state for";
            daemon.removeState?.();
        } catch (error) {
            failed++;
            console.error(`  warning: could not ${action} ${daemon.label}: ${(error as Error).message}`);
        }
    }
    if (failed > 0) {
        const removed = daemons.filter(daemon => !existsSync(daemon.stateFile)).length;
        console.error(
            `Stopped: ${stopped} daemon(s). Removed: ${removed} daemon state file(s). `
            + `Skipping the rest of uninstall because ${failed} daemon operation(s) failed.`,
        );
    }
    return failed === 0;
}

/**
 * 收集归 ParaX 所有且可安全删除的目标
 * @param options 卸载范围和宿主目录
 * @returns 删除目标和旧版 Codex 插件归属
 */
function collectTargets(options: {
    agyOnly: boolean;
    keepState: boolean;
    stateDir: string;
    claudeConfigDir: string;
    codexHome: string;
}) {
    const {agyOnly, keepState, stateDir, claudeConfigDir, codexHome} = options;
    const targets: string[] = [];
    const links = new Set<string>();
    const legacyDirs = new Set<string>();
    const cleanupDirs: string[] = [];
    const plugin = agyPluginRoot();
    const protectedPaths = [HOME, claudeConfigDir, codexHome, hostConfigRoot("agy"), plugin, process.cwd()];
    /**
     * 用同一份归属标记确定删除目标和需要保留的源码目录
     * @param root 运行时或插件目录
     * @param host 预期宿主名
     */
    function collectRuntime(root: string, host: string): boolean {
        const marker = readRuntimeOwnership(root);
        if (marker?.installation.method === "git") {
            protectedPaths.push(marker.installation.source);
        }
        if (marker?.host !== host) {
            return false;
        }
        targets.push(root);
        return true;
    }
    collectRuntime(plugin, "agy");
    // 父目录是链接时，跳过所有宿主的运行时
    const runtimes = regularDirectory(RUNTIMES_PARENT);
    const agyOwned = runtimes && collectRuntime(AGY_RUNTIME, "agy");
    const claudeOwned = !agyOnly && runtimes && collectRuntime(CLAUDE_RUNTIME, "claude");
    const codexOwned = !agyOnly && runtimes && collectRuntime(CODEX_RUNTIME, "codex");
    if (agyOwned || claudeOwned || codexOwned) {
        cleanupDirs.push(RUNTIMES_PARENT);
    }
    if (agyOnly) {
        return {targets, links, legacyDirs, cleanupDirs, legacyCodexOwned: false};
    }
    const skills = codexSkillsRoot(codexHome);
    const legacyCodexOwned = collectRuntime(LEGACY_CODEX_RUNTIME, "codex");
    for (const link of ownedClaudeSkills(join(claudeConfigDir, "skills"), claudeOwned)) {
        links.add(link);
        if (basename(link) === "SKILL.md" && readdirSync(dirname(link)).length === 1) {
            legacyDirs.add(dirname(link));
        }
    }
    for (const link of ownedCodexSkills(skills, codexOwned ? join(CODEX_RUNTIME, HOST_DIR.CODEX_SKILLS) : null)) {
        links.add(link);
    }
    const windows = process.platform === "win32";
    const installRoot = !windows && process.env.PARAX_INSTALL_ROOT ? resolve(process.env.PARAX_INSTALL_ROOT) : DEFAULT_INSTALL_ROOT;
    if (existsSync(join(ROOT, ".git"))) {
        protectedPaths.push(ROOT);
    }
    if (regularDirectory(installRoot) && (installRoot === DEFAULT_INSTALL_ROOT
        || realpathSync(ROOT) === join(realpathSync(installRoot), "releases", PACKAGE_VERSION))) {
        // 混用目录只清理自管版本和版本指针
        const releases = join(installRoot, "releases");
        const versions = regularDirectory(releases) ? readdirSync(releases).map(name => join(releases, name)) : [];
        const owned = versions.filter(path => {
            const version = basename(path);
            if (!VERSION_PATTERN.test(version) || existsSync(join(path, ".git"))) {
                return false;
            }
            try {
                const pkg = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
                return pkg?.name === PARAX_PACKAGE_NAME && pkg.version === version;
            } catch {
                return false;
            }
        });
        const pointer = join(installRoot, CURRENT_VERSION_FILE);
        const hasPointer = regularFile(pointer);
        const wholeRoot = installRoot !== RUNTIMES_PARENT && owned.length === versions.length && readdirSync(installRoot).every(name =>
            (name === "releases" && regularDirectory(releases)) || (name === CURRENT_VERSION_FILE && hasPointer)
        );
        const removals = wholeRoot ? [installRoot] : owned;
        if (!wholeRoot && hasPointer) {
            removals.push(pointer);
        }
        const keep = [...protectedPaths, skills, ...(keepState ? [stateDir] : [])];
        if (removals.some(target => keep.some(path => pathContains(target, path)))) {
            throw new Error(`unsafe PARAX_INSTALL_ROOT ${installRoot}; remove managed releases manually`);
        }
        targets.push(...removals);
    }
    const launcher = windows ? join(process.env.LOCALAPPDATA ?? join(HOME, "AppData", "Local"), "parax", "bin", "parax.cmd")
        : resolve(process.env.PARAX_BIN_DIR || join(HOME, ".local", "bin"), "parax");
    const marker = windows ? "@rem parax-managed-launcher" : "# parax-managed-launcher";
    if (regularFile(launcher) && readFileSync(launcher, "utf8").split(/\r?\n/).includes(marker)) {
        targets.push(launcher);
    }
    if (!keepState && existsSync(stateDir)) {
        assertSafeStateRoot(stateDir, protectedPaths);
        // 清理状态时保留外来运行时、混用的安装目录和第三方入口所在的子树
        const state = resolve(stateDir);
        // 状态根是软链时只考虑经由这条链接访问的入口，不遍历目标目录
        const directory = regularDirectory(state);
        const contains = directory ? pathContains : lexicallyContains;
        const foreign = [...new Set([RUNTIMES_PARENT, installRoot, DEFAULT_INSTALL_ROOT, dirname(launcher), skills])].filter(root =>
            contains(state, root) && pathEntryExists(root) && !targets.includes(root)
        );
        if (!foreign.length) {
            targets.push(state);
        } else if (directory) {
            // 安装或技能目录与状态根重合时，只清理已知的业务数据和运行记录
            const shared = foreign.some(root => pathContains(root, state));
            if (!shared && foreign.every(root => cleanupDirs.includes(root))) {
                cleanupDirs.push(state);
            }
            const db = basename(paraxDbPath(state));
            const entries = shared ? [
                db, `${db}-wal`, `${db}-shm`, "projects", "tmp", "claude-recovery", "codex-recovery",
                "slug-cache", "codex-hooks", "hook-errors.log", "chromium-profile",
                "agy-hooks", "design-daemon.log", "design-daemon.log.1", ".codex-model-probe", ...Object.values(UPDATE_STATE_FILES),
            ].filter(name => pathEntryExists(join(state, name))) : readdirSync(state);
            targets.push(...entries.map(name => join(state, name))
                .filter(path => !foreign.some(root => pathContains(path, root))));
        }
    } else if (keepState && existsSync(recoveryPaths().root)) {
        targets.push(recoveryPaths().root);
    }
    return {targets: [...new Set([...links, ...legacyDirs, ...targets])], links, legacyDirs, cleanupDirs, legacyCodexOwned};
}

/**
 * 停止 Claude 恢复进程并确认卸载可以继续
 */
function stopRecoveryWorkers(): boolean {
    const currentRecovery = inspectClaudeRecovery();
    if (currentRecovery.stale > 0 || currentRecovery.malformed > 0) {
        console.error(
            "Claude recovery state is malformed or points to an unverified process"
            + ` (stale: ${currentRecovery.stale}, malformed: ${currentRecovery.malformed}). Nothing was removed.`,
        );
        return false;
    }
    const recoveryStop = stopAllClaudeRecoveryWorkers();
    const remainingRecovery = inspectClaudeRecovery();
    if (
        recoveryStop.refused > 0
        || recoveryStop.stale > 0
        || remainingRecovery.waiting > 0
        || remainingRecovery.resuming > 0
        || remainingRecovery.stale > 0
        || remainingRecovery.malformed > 0
    ) {
        const unsafe = recoveryStop.stale + remainingRecovery.waiting + remainingRecovery.resuming
            + remainingRecovery.stale + remainingRecovery.malformed;
        console.error(
            "Claude recovery workers could not be stopped safely"
            + ` (refused processes: ${recoveryStop.refused}, unsafe states: ${unsafe}). Nothing was removed.`,
        );
        return false;
    }

    return true;
}

/**
 * 执行卸载预览、确认和删除流程
 *
 * @returns 卸载流程完成后的 Promise
 */
async function main(): Promise<void> {
    const args = process.argv.slice(2);
    let agyOnly = false;
    for (let index = 0; index < args.length; index++) {
        const arg = args[index]!;
        if (arg === "--host") {
            const host = args[++index];
            if (!host || host.startsWith("-")) {
                console.error("parax-uninstall: --host requires a value (agy)");
                process.exitCode = 2;
                return;
            }
            if (host !== "agy") {
                console.error(`parax-uninstall: --host only supports agy (got "${host}")`);
                process.exitCode = 2;
                return;
            }
            if (agyOnly) {
                console.error("parax-uninstall: --host may only be specified once");
                process.exitCode = 2;
                return;
            }
            agyOnly = true;
        } else if (!(UNINSTALL_FLAGS as readonly string[]).includes(arg)) {
            console.error(`parax-uninstall: unknown argument "${arg}" (accepts --host agy | ${UNINSTALL_FLAGS.join(" | ")})`);
            process.exitCode = 2;
            return;
        }
    }
    if (args.includes("--help") || args.includes("-h")) {
        process.stdout.write([
            "Usage: parax uninstall [--host agy] [--force] [--keep-state]",
            "",
            "  --host agy    remove only the AGY runtime and plugin",
            "  --force       delete without the confirmation preview",
            "  --keep-state  preserve parax plans, ledgers, learnings, and preferences",
            "",
            "This command leaves the shared Bun installation and Git source checkout in place.",
            "",
        ].join("\n"));
        return;
    }

    const force = args.includes("--force");
    const keepState = args.includes("--keep-state");
    const env = agyOnly ? {} : process.env;
    const stateDir = paraxStateRoot(env);
    const claudeConfigDir = hostConfigRoot("claude", env);
    const settingsPath = join(claudeConfigDir, "settings.json");
    const codexHome = hostConfigRoot("codex", env);
    const configErrors = validateAllConfigs(ALL_HOST_CONFIGS);
    if (configErrors.length > 0) {
        for (const error of configErrors) {
            console.error(`host-config: ${error}`);
        }
        process.exitCode = 1;
        return;
    }

    const daemons = agyOnly ? [] : collectDaemons(stateDir);
    const {targets, links, legacyDirs, cleanupDirs, legacyCodexOwned} = collectTargets({agyOnly, keepState, stateDir, claudeConfigDir, codexHome});
    let hookCount = 0;
    if (!agyOnly) {
        hookCount = ownedHookCount(settingsPath);
        try {
            hookCount += inspectCodexHooks(CODEX_RUNTIME, codexHome, [LEGACY_CODEX_RUNTIME]).owned;
        } catch {
            // 配置损坏时仍继续移除能够确认所有权的其他目标
        }
    }
    if (targets.length === 0 && hookCount === 0 && daemons.length === 0) {
        console.log(agyOnly ? "Nothing to remove. AGY integration is not installed." : "Nothing to remove — ParaX is not installed.");
        return;
    }

    const preview = daemons.map((daemon) => `Stop ${daemon.label} (${daemon.stateFile})`);
    preview.push(...targets, ...cleanupDirs.map(path => `Remove if empty: ${path}`));
    const codexEnv = legacyCodexOwned ? hostEnvironment("codex") : null;
    const pluginId = legacyCodexOwned && (codexEnv || existsSync(codexMarketplaceRoot(LEGACY_CODEX_RUNTIME)))
        ? codexPluginId(LEGACY_CODEX_PLUGIN_IDENTITY) : null;
    if (pluginId) {
        preview.push(`Codex plugin registration ${pluginId}`);
    }
    if (hookCount > 0) {
        preview.push(`${hookCount} ParaX-managed host hook entries`);
    }
    if (!agyOnly && existsSync(recoveryPaths().root)) {
        const recovery = inspectClaudeRecovery();
        preview.push(`Claude recovery workers and local state (${recovery.sessions} sessions)`);
    }
    const interactive = !force && Boolean(process.stdin.isTTY && process.stdout.isTTY);
    if (interactive) {
        intro(agyOnly ? "Remove ParaX from AGY" : "Remove ParaX");
        note(preview.join("\n"), "Items to remove");
    } else {
        console.log(agyOnly ? "This will remove ParaX from AGY:" : "This will remove ParaX from your system:");
        for (const line of preview) {
            console.log(`  ${line}`);
        }
    }

    if (!force) {
        if (interactive) {
            const approved = await confirm({
                message: "Continue?",
                initialValue: false,
            });
            if (isCancel(approved) || approved !== true) {
                cancel("Uninstall cancelled");
                return;
            }
        } else {
            const reply = prompt("Continue? [y/N]") ?? "";
            if (!/^y(es)?$/i.test(reply.trim())) {
                console.log("Uninstall cancelled");
                return;
            }
        }
    }

    if (!agyOnly && !stopRecoveryWorkers()) {
        process.exitCode = 1;
        return;
    }
    if (!await stopDaemons(daemons)) {
        process.exitCode = 1;
        return;
    }

    let removed = 0;
    let failed = 0;
    if (pluginId) {
        /**
         * 报告旧插件清理失败并终止卸载
         * @param message 失败原因
         */
        function failPluginRemoval(message: string): void {
            console.error(`  warning: could not remove Codex plugin ${pluginId}: ${message}`);
            console.error(
                `Stopped: ${daemons.length} daemons. Removed: ${removed} owned entries.`
                + " ParaX uninstall incomplete: 1 operation(s) failed.",
            );
            process.exitCode = 1;
        }
        if (!codexEnv) {
            return failPluginRemoval("Codex CLI is unavailable to remove the legacy marketplace registration");
        }
        let result;
        try {
            result = removeCodexPlugin(LEGACY_CODEX_RUNTIME, LEGACY_CODEX_PLUGIN_IDENTITY, ROOT, codexEnv);
        } catch (error) {
            return failPluginRemoval((error as Error).message);
        }
        if (result.foreignRegistration) {
            return failPluginRemoval(`Codex registration ${pluginId} is foreign and was preserved`);
        }
        removed += Number(result.pluginRemoved) + Number(result.marketplaceRemoved);
    }
    if (!agyOnly) {
        try {
            removed += removeOwnedHooks(settingsPath);
        } catch (error) {
            failed++;
            console.error(`  warning: could not update ${settingsPath}: ${(error as Error).message}`);
        }
        try {
            removed += removeCodexHooks(
                [CODEX_RUNTIME, LEGACY_CODEX_RUNTIME],
                codexHome,
            ).removed;
        } catch (error) {
            failed++;
            console.error(`  warning: could not update ${join(codexHome, "hooks.json")}: ${(error as Error).message}`);
        }
    }
    for (const target of [...targets, ...cleanupDirs]) {
        try {
            if (links.has(target)) {
                unlinkSync(target);
            } else if (legacyDirs.has(target) || cleanupDirs.includes(target)) {
                if (!regularDirectory(target) || readdirSync(target).length > 0) {
                    continue;
                }
                rmdirSync(target);
            } else {
                rmSync(target, {recursive: true, force: true});
            }
            removed++;
        } catch (error) {
            failed++;
            console.error(`  warning: could not remove ${target}: ${(error as Error).message}`);
        }
    }
    if (failed > 0) {
        console.error(
            `Stopped: ${daemons.length} daemons. Removed: ${removed} owned entries.`
            + ` ParaX uninstall incomplete: ${failed} operation(s) failed.`,
        );
        process.exitCode = 1;
        return;
    }
    const complete = agyOnly ? "ParaX AGY integration uninstalled."
        : `Stopped: ${daemons.length} daemons. Removed: ${removed} owned entries. ParaX runtime integration uninstalled.`;
    const sourceKept = "The Git source checkout and shared Bun installation were not removed.";
    if (interactive) {
        outro(`${complete}\n${sourceKept}`);
    } else {
        console.log(complete);
        console.log(sourceKept);
    }
}

if (import.meta.main) {
    try {
        await main();
    } catch (error) {
        console.error(`ParaX uninstall failed: ${(error as Error).message}`);
        process.exitCode = 1;
    }
}
