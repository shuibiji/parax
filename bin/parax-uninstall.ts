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
    readlinkSync,
    readdirSync,
    rmSync,
} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from "node:path";

import {ALL_HOST_CONFIGS, getHostConfig} from "../hosts";
import {paraxStateRoot} from "../lib/config/settings.ts";
import {codexSkillsRoot, hostConfigRoot} from "../lib/platform/skill-routing-files.ts";
import {stopBrowserDaemon} from "../lib/browser/browser-daemon-client.ts";
import {
    isProcessAlive as isBrowserProcessAlive,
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
    isProcessAlive as isDesignProcessAlive,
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
import {withFileLock, writeFileAtomic} from "../lib/atomic-file.ts";
import {
    agyPluginRoot,
    pathEntryExists,
    runtimeRoot,
    readParaxPackageName,
    readRuntimeOwnership,
    UPDATE_STATE_FILES,
} from "../lib/platform/ownership.ts";
import {VERSION_PATTERN} from "../lib/artifacts/version-artifact.ts";
import {validateAllConfigs} from "../scripts/host-config.ts";

// 当前 ParaX 包根目录
const ROOT = join(import.meta.dir, "..");
// 当前 ParaX 包版本
const PACKAGE_VERSION = (JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
) as {version: string}).version;
// 卸载命令接受的参数闭集
const UNINSTALL_FLAGS = ["--force", "--keep-state", "--help", "-h"] as const;
// 当前命令行参数
const ARGS = process.argv.slice(2);
const hostIndex = ARGS.indexOf("--host");
const AGY_ONLY = hostIndex !== -1 && ARGS[hostIndex + 1] === "agy";
if (AGY_ONLY) {
    ARGS.splice(hostIndex, 2);
}
// 不在参数闭集中的命令行参数
const UNKNOWN_ARGS = ARGS.filter(
    (argument) => !(UNINSTALL_FLAGS as readonly string[]).includes(argument),
);

if (UNKNOWN_ARGS.length > 0) {
    process.stderr.write(
        `parax-uninstall: unknown argument "${UNKNOWN_ARGS[0]}" (accepts ${UNINSTALL_FLAGS.join(" | ")})\n`,
    );
    process.exit(2);
}
if (ARGS.includes("--help") || ARGS.includes("-h")) {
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
    process.exit(0);
}

// 是否跳过交互确认
const FORCE = ARGS.includes("--force");
// 是否保留 ParaX 状态数据
const KEEP_STATE = ARGS.includes("--keep-state");
// 当前用户主目录
const HOME = homedir();
// ParaX 状态目录
const STATE_DIR = paraxStateRoot(AGY_ONLY ? {} : process.env);
// Claude 配置目录
const CLAUDE_CONFIG_DIR = hostConfigRoot("claude", AGY_ONLY ? {} : process.env);
// Claude 技能目录
const CLAUDE_SKILLS_DIR = join(CLAUDE_CONFIG_DIR, "skills");
// Claude 设置文件路径
const CLAUDE_SETTINGS = join(CLAUDE_CONFIG_DIR, "settings.json");
// Claude 宿主配置
const CLAUDE_HOST = getHostConfig("claude");
// Codex 宿主配置
const CODEX_HOST = getHostConfig("codex");
// Codex 配置目录
const CODEX_HOME = hostConfigRoot("codex", AGY_ONLY ? {} : process.env);
// Claude 自管运行时目录
const CLAUDE_RUNTIME = join(HOME, CLAUDE_HOST.globalRoot);
// Codex 自管运行时目录
const CODEX_RUNTIME = join(HOME, CODEX_HOST.globalRoot);
// 旧版 Codex 递归运行时目录
const LEGACY_CODEX_RUNTIME = legacyCodexRuntimeRoot(HOME);
// 旧版 Codex 插件身份
const LEGACY_CODEX_PLUGIN_IDENTITY = legacyCodexPluginIdentity(PACKAGE_VERSION);

/**
 * 描述 Claude 设置中的钩子条目
 */
interface HookEntry {
    hooks?: Array<{command?: unknown}>;
    [key: string]: unknown;
}

/**
 * 描述卸载器读取的 Claude 设置结构
 */
interface ClaudeSettings {
    hooks?: Record<string, HookEntry[]>;
    [key: string]: unknown;
}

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
 * 解析符号链接指向的绝对路径
 *
 * @param path 待检查路径
 * @returns 链接目标；路径不是有效符号链接时返回 null
 */
function linkedSource(path: string): string | null {
    try {
        if (!lstatSync(path).isSymbolicLink()) {
            return null;
        }
        return resolve(dirname(path), readlinkSync(path));
    } catch {
        return null;
    }
}

/**
 * 判断 Claude 技能链接是否指向当前自管运行时
 *
 * @param path 技能链接路径
 * @returns 是否属于当前 Claude 运行时
 */
function isCurrentClaudeSkill(path: string): boolean {
    const source = linkedSource(path);
    const plugin = join(CLAUDE_RUNTIME, "claude-plugin");
    const legacySkills = join(CLAUDE_RUNTIME, "claude-skills");
    return source !== null
        && (
            source === plugin
            || source === legacySkills
            || source.startsWith(`${legacySkills}${sep}`)
        );
}

/**
 * 判断 Claude 技能目录是否链接到旧版 ParaX 包
 *
 * @param path 技能目录路径
 * @returns 是否属于旧版 ParaX 包
 */
function isLegacyClaudeSkill(path: string): boolean {
    const skillMd = join(path, "SKILL.md");
    const source = linkedSource(skillMd);
    if (!source) {
        return false;
    }
    const match = source.match(/^(.*)[/\\]skills[/\\][^/\\]+[/\\]SKILL\.md$/);
    return Boolean(match && readParaxPackageName(match[1]!) !== null);
}

/**
 * 收集归 ParaX 所有的 Claude 技能路径
 * @param owned 当前运行时是否归 Claude 管理
 * @returns 可安全删除的 Claude 技能路径
 */
function ownedClaudeSkills(owned: boolean): string[] {
    if (!existsSync(CLAUDE_SKILLS_DIR)) {
        return [];
    }
    return readdirSync(CLAUDE_SKILLS_DIR)
        .filter((entry) => entry === "parax" || entry.startsWith("parax-"))
        .map((entry) => join(CLAUDE_SKILLS_DIR, entry))
        .filter((path) => (owned && isCurrentClaudeSkill(path)) || isLegacyClaudeSkill(path));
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

// 旧设置可单独引用运行时根目录，也可引用完整命令路径
const CLAUDE_HOOK_COMMAND = new RegExp(`^["']?${RegExp.escape(CLAUDE_RUNTIME)}["']?/hosts/claude/hooks/`);

/**
 * 判断命令是否指向 ParaX 的 Claude 钩子
 * @param hook 组内的单条钩子
 */
function isOwnedHook(hook: {command?: unknown}): boolean {
    return typeof hook.command === "string" && CLAUDE_HOOK_COMMAND.test(hook.command);
}

/**
 * 统计归 ParaX 所有的 Claude 设置钩子
 *
 * @returns 已识别钩子数量
 */
function ownedHookCount(): number {
    if (!existsSync(CLAUDE_SETTINGS)) {
        return 0;
    }
    try {
        const settings = JSON.parse(readFileSync(CLAUDE_SETTINGS, "utf8")) as ClaudeSettings;
        return Object.values(settings.hooks ?? {})
            .flat()
            .flatMap((entry) => entry?.hooks ?? [])
            .filter(isOwnedHook)
            .length;
    } catch {
        return 0;
    }
}

/**
 * 从 Claude 设置中删除归 ParaX 所有的钩子
 *
 * @returns 已删除钩子数量
 */
function removeOwnedHooks(): number {
    if (!existsSync(CLAUDE_SETTINGS)) {
        return 0;
    }
    return withFileLock(CLAUDE_SETTINGS, "parax uninstall", () => {
        if (!existsSync(CLAUDE_SETTINGS)) {
            return 0;
        }
        const parsed = JSON.parse(readFileSync(CLAUDE_SETTINGS, "utf8")) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("settings root is not an object");
        }
        const settings = parsed as ClaudeSettings;
        const hooks = settings.hooks ?? {};
        let removed = 0;
        for (const event of Object.keys(hooks)) {
            const entries = Array.isArray(hooks[event]) ? hooks[event]! : [];
            const kept = entries.filter((entry) => {
                if (!entry?.hooks?.length) {
                    return true;
                }
                const before = entry.hooks.length;
                entry.hooks = entry.hooks.filter((hook) => !isOwnedHook(hook));
                removed += before - entry.hooks.length;
                return entry.hooks.length > 0;
            });
            if (kept.length > 0) {
                hooks[event] = kept;
            } else {
                delete hooks[event];
            }
        }
        if (removed === 0) {
            return 0;
        }
        if (Object.keys(hooks).length > 0) {
            settings.hooks = hooks;
        } else {
            delete settings.hooks;
        }

        copyFileSync(CLAUDE_SETTINGS, `${CLAUDE_SETTINGS}.bak`);
        writeFileAtomic(CLAUDE_SETTINGS, `${JSON.stringify(settings, null, 2)}\n`);
        return removed;
    });
}

/**
 * 判断子路径是否位于父路径内
 *
 * @param parent 父路径
 * @param child 待检查子路径
 * @returns 子路径是否等于或位于父路径内
 */
function pathContains(parent: string, child: string): boolean {
    const path = relative(parent, child);
    return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/**
 * 校验状态目录是否可由卸载器安全删除
 * @param protectedPaths 需要保留的目录
 */
function assertSafeStateRoot(protectedPaths: string[]): void {
    const target = resolve(STATE_DIR);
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
 *
 * @returns 待停止的后台服务列表
 */
function collectDaemons(): DaemonShutdown[] {
    if (!existsSync(STATE_DIR)) {
        return [];
    }
    const projects = join(STATE_DIR, "projects");
    if (!regularDirectory(projects)) {
        return [];
    }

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
            const browserStateFile = join(dir, "daemon.json");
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
                } else if (state && isBrowserProcessAlive(state.pid)) {
                    console.error(`  warning: skipped unverified Browser daemon state ${browserStateFile}`);
                }
            } catch (error) {
                console.error(`  warning: skipped Browser daemon state ${browserStateFile}: ${(error as Error).message}`);
            }
        }

        const designStateFile = join(project, "design.json");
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
                } else if (state && isDesignProcessAlive(state.pid)) {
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
 *
 * @returns 删除目标和旧版 Codex 插件归属
 */
function collectTargets() {
    const targets: string[] = [];
    const agy = getHostConfig("agy");
    const plugin = agyPluginRoot();
    const protectedPaths = [HOME, CLAUDE_CONFIG_DIR, CODEX_HOME, hostConfigRoot("agy"), plugin, process.cwd()];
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
    collectRuntime(runtimeRoot(agy), "agy");
    if (AGY_ONLY) {
        return {targets, legacyCodexOwned: false};
    }
    const skills = codexSkillsRoot(CODEX_HOME);
    const claudeOwned = collectRuntime(CLAUDE_RUNTIME, "claude");
    const codexOwned = collectRuntime(CODEX_RUNTIME, "codex");
    const legacyCodexOwned = collectRuntime(LEGACY_CODEX_RUNTIME, "codex");
    targets.unshift(...ownedClaudeSkills(claudeOwned), ...ownedCodexSkills(skills, codexOwned ? join(CODEX_RUNTIME, "codex-skills") : null));
    const windows = process.platform === "win32";
    const defaultRoot = join(HOME, ".parax", "install");
    const installRoot = !windows && process.env.PARAX_INSTALL_ROOT ? resolve(process.env.PARAX_INSTALL_ROOT) : defaultRoot;
    if (existsSync(join(ROOT, ".git"))) {
        protectedPaths.push(ROOT);
    }
    if (regularDirectory(installRoot) && (installRoot === defaultRoot || ROOT === join(installRoot, "releases", PACKAGE_VERSION))) {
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
                return pkg?.name === "parax-skills" && pkg.version === version;
            } catch {
                return false;
            }
        });
        const pointer = join(installRoot, "current-version");
        const hasPointer = regularFile(pointer);
        const wholeRoot = owned.length === versions.length && readdirSync(installRoot).every(name =>
            (name === "releases" && regularDirectory(releases)) || (name === "current-version" && hasPointer)
        );
        const removals = wholeRoot ? [installRoot] : owned;
        if (!wholeRoot && hasPointer) {
            removals.push(pointer);
        }
        const keep = [...protectedPaths, skills, ...(KEEP_STATE ? [STATE_DIR] : [])];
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
    if (!KEEP_STATE && existsSync(STATE_DIR)) {
        assertSafeStateRoot(protectedPaths);
        // 清理状态时保留外来运行时、混用的安装目录和第三方入口所在的子树
        const state = resolve(STATE_DIR);
        const foreign = [...new Set([CLAUDE_RUNTIME, runtimeRoot(agy), installRoot, defaultRoot, dirname(launcher), skills])].filter(root =>
            pathContains(state, root) && pathEntryExists(root) && !targets.includes(root)
        );
        if (foreign.length) {
            // 安装或技能目录与状态根重合时，只清理已知的业务数据和运行记录
            const shared = foreign.includes(state);
            const entries = shared ? [
                "parax.db", "parax.db-wal", "parax.db-shm", "projects", "tmp", "claude-recovery", "codex-recovery",
                "slug-cache", "codex-hooks", "hook-errors.log", "chromium-profile",
                "agy-hooks", "design-daemon.log", "design-daemon.log.1", ".codex-model-probe", ...Object.values(UPDATE_STATE_FILES),
            ].filter(name => pathEntryExists(join(state, name))) : readdirSync(state);
            targets.push(...entries.map(name => join(state, name))
                .filter(path => !foreign.some(root => pathContains(path, root))));
        } else {
            targets.push(STATE_DIR);
        }
    } else if (KEEP_STATE && existsSync(recoveryPaths().root)) {
        targets.push(recoveryPaths().root);
    }
    return {targets: [...new Set(targets)], legacyCodexOwned};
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
    const configErrors = validateAllConfigs(ALL_HOST_CONFIGS);
    if (configErrors.length > 0) {
        for (const error of configErrors) {
            console.error(`host-config: ${error}`);
        }
        process.exitCode = 1;
        return;
    }

    const daemons = AGY_ONLY ? [] : collectDaemons();
    const {targets, legacyCodexOwned} = collectTargets();
    let hookCount = 0;
    if (!AGY_ONLY) {
        hookCount = ownedHookCount();
        try {
            hookCount += inspectCodexHooks(CODEX_RUNTIME, CODEX_HOME, [LEGACY_CODEX_RUNTIME]).owned;
        } catch {
            // 配置损坏时仍继续移除能够确认所有权的其他目标
        }
    }
    if (targets.length === 0 && hookCount === 0 && daemons.length === 0) {
        console.log(AGY_ONLY ? "Nothing to remove. AGY integration is not installed." : "Nothing to remove — ParaX is not installed.");
        return;
    }

    const preview = daemons.map((daemon) => `Stop ${daemon.label} (${daemon.stateFile})`);
    preview.push(...targets);
    const pluginId = legacyCodexOwned && (Bun.which("codex") || existsSync(codexMarketplaceRoot(LEGACY_CODEX_RUNTIME)))
        ? codexPluginId(LEGACY_CODEX_PLUGIN_IDENTITY) : null;
    if (pluginId) {
        preview.push(`Codex plugin registration ${pluginId}`);
    }
    if (hookCount > 0) {
        preview.push(`${hookCount} ParaX-managed host hook entries`);
    }
    if (!AGY_ONLY && existsSync(recoveryPaths().root)) {
        const recovery = inspectClaudeRecovery();
        preview.push(`Claude recovery workers and local state (${recovery.sessions} sessions)`);
    }
    const interactive = !FORCE && Boolean(process.stdin.isTTY && process.stdout.isTTY);
    if (interactive) {
        intro(AGY_ONLY ? "Remove ParaX from AGY" : "Remove ParaX");
        note(preview.join("\n"), "Items to remove");
    } else {
        console.log(AGY_ONLY ? "This will remove ParaX from AGY:" : "This will remove ParaX from your system:");
        for (const line of preview) {
            console.log(`  ${line}`);
        }
    }

    if (!FORCE) {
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

    if (!AGY_ONLY && !stopRecoveryWorkers()) {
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
        let result;
        try {
            result = removeCodexPlugin(LEGACY_CODEX_RUNTIME, LEGACY_CODEX_PLUGIN_IDENTITY, ROOT);
        } catch (error) {
            return failPluginRemoval((error as Error).message);
        }
        if (result.foreignRegistration) {
            return failPluginRemoval(`Codex registration ${pluginId} is foreign and was preserved`);
        }
        removed += Number(result.pluginRemoved) + Number(result.marketplaceRemoved);
    }
    if (!AGY_ONLY) {
        try {
            removed += removeOwnedHooks();
        } catch (error) {
            failed++;
            console.error(`  warning: could not update ${CLAUDE_SETTINGS}: ${(error as Error).message}`);
        }
        try {
            removed += removeCodexHooks(
                [CODEX_RUNTIME, LEGACY_CODEX_RUNTIME],
                CODEX_HOME,
            ).removed;
        } catch (error) {
            failed++;
            console.error(`  warning: could not update ${join(CODEX_HOME, "hooks.json")}: ${(error as Error).message}`);
        }
    }
    for (const target of targets) {
        try {
            rmSync(target, {recursive: true, force: true});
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
    const complete = AGY_ONLY ? "ParaX AGY integration uninstalled."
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
        process.exit(1);
    }
}
