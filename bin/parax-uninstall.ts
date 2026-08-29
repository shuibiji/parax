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
import {basename, dirname, join, resolve, sep} from "node:path";

import {ALL_HOST_CONFIGS, getHostConfig} from "../hosts";
import {stopBrowserDaemon} from "../lib/browser-daemon-client.ts";
import {
    isProcessAlive as isBrowserProcessAlive,
    readBrowserState,
    removeBrowserState,
    verifyBrowserProcessIdentity,
} from "../lib/browser-state.ts";
import {stopDesignDaemon} from "../lib/design-daemon-client.ts";
import {
    inspectClaudeRecovery,
    recoveryPaths,
    stopAllClaudeRecoveryWorkers,
} from "../lib/claude-recovery.ts";
import {
    isProcessAlive as isDesignProcessAlive,
    readDesignDaemonState,
    verifyDesignDaemonIdentity,
} from "../lib/design-daemon-state.ts";
import {
    inspectCodexHooks,
    removeCodexHooks,
} from "../lib/codex-hooks.ts";
import {
    codexPluginId,
    removeCodexPlugin,
    type CodexPluginIdentity,
} from "../lib/codex-plugin.ts";
import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {uiText} from "../lib/ui-locale.ts";
import {
    isOwnedRuntime,
    isOwnedRuntimeRoot,
    readParaxPackageName,
} from "../lib/runtime-ownership.ts";
import {validateAllConfigs} from "../scripts/host-config.ts";

// 当前 ParaX 包根目录
const ROOT = join(import.meta.dir, "..");
// 当前 ParaX 包版本
const PACKAGE_VERSION = (JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
) as {version: string}).version;
// 卸载命令接受的参数闭集
const UNINSTALL_FLAGS = ["--force", "--keep-state", "--help", "-h"] as const;
// ParaX 设置钩子的来源标记
const HOOK_SOURCE = "parax-npm-setup";
// 当前命令行参数
const ARGS = process.argv.slice(2);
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
        "Usage: parax uninstall [--force] [--keep-state]",
        "",
        "  --force       delete without the confirmation preview",
        "  --keep-state  preserve parax plans, ledgers, learnings, and preferences",
        "",
        "This command leaves the global npm package or Git source checkout in place.",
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
const STATE_DIR = process.env["PARAX_STATE_ROOT"] ?? join(HOME, ".parax");
// Claude 配置目录
const CLAUDE_CONFIG_DIR = process.env["CLAUDE_CONFIG_DIR"] ?? join(HOME, ".claude");
// Claude 技能目录
const CLAUDE_SKILLS_DIR = join(CLAUDE_CONFIG_DIR, "skills");
// Claude 设置文件路径
const CLAUDE_SETTINGS = join(CLAUDE_CONFIG_DIR, "settings.json");
// Claude 宿主配置
const CLAUDE_HOST = getHostConfig("claude");
// Codex 宿主配置
const CODEX_HOST = getHostConfig("codex");
// Codex 配置目录
const CODEX_HOME = resolve(process.env["CODEX_HOME"] ?? join(HOME, ".codex"));
// Claude 自管运行时目录
const CLAUDE_RUNTIME = join(HOME, CLAUDE_HOST.globalRoot);
// Codex 自管运行时目录
const CODEX_RUNTIME = join(HOME, CODEX_HOST.globalRoot);
// Codex 全局 Skill 发现目录
const CODEX_SKILLS_DIR = codexSkillsDirectory();
// 旧版 Codex 递归运行时目录
const LEGACY_CODEX_RUNTIME = join(HOME, ".codex", "skills", "parax");
// 旧版 Codex 插件身份
const LEGACY_CODEX_PLUGIN_IDENTITY: CodexPluginIdentity = {
    name: "parax",
    marketplace: "parax-local",
    version: PACKAGE_VERSION,
};

/**
 * 返回 Codex 全局 Skill 发现目录
 * @returns 全局 Skill 目录
 */
function codexSkillsDirectory(): string {
    const root = CODEX_HOST.install.globalSkillRoot;
    if (!root) {
        throw new Error("Codex host does not declare a global Skill root");
    }
    return join(HOME, root);
}

/**
 * 描述 Claude 设置中的钩子条目
 */
interface HookEntry {
    _parax_source?: string;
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
        && isOwnedRuntime(CLAUDE_HOST)
        && (
            source === plugin
            || source === legacySkills
            || source.startsWith(`${legacySkills}/`)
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
 * 判断 Codex 技能链接是否属于 ParaX 运行时
 *
 * @param path 技能链接路径
 * @returns 是否属于当前或旧版 ParaX 运行时
 */
function isOwnedCodexSkill(path: string): boolean {
    const source = linkedSource(path);
    if (!source) {
        return false;
    }
    const canonical = join(CODEX_RUNTIME, "codex-skills");
    if (
        isOwnedRuntime(CODEX_HOST)
        && (source === canonical || source.startsWith(`${canonical}/`))
    ) {
        return true;
    }
    const match = source.match(/^(.*)[/\\]\.agents[/\\]skills[/\\]parax-[^/\\]+$/);
    return Boolean(match && readParaxPackageName(match[1]!) !== null);
}

/**
 * 收集归 ParaX 所有的 Claude 技能路径
 *
 * @returns 可安全删除的 Claude 技能路径
 */
function ownedClaudeSkills(): string[] {
    if (!existsSync(CLAUDE_SKILLS_DIR)) {
        return [];
    }
    return readdirSync(CLAUDE_SKILLS_DIR)
        .filter((entry) => entry === "parax" || entry.startsWith("parax-"))
        .map((entry) => join(CLAUDE_SKILLS_DIR, entry))
        .filter((path) => isCurrentClaudeSkill(path) || isLegacyClaudeSkill(path));
}

/**
 * 收集归 ParaX 所有的 Codex 技能路径
 *
 * @returns 可安全删除的 Codex 技能路径
 */
function ownedCodexSkills(): string[] {
    if (!existsSync(CODEX_SKILLS_DIR)) {
        return [];
    }
    return readdirSync(CODEX_SKILLS_DIR)
        .filter((entry) => entry.startsWith("parax-") && entry !== "parax")
        .map((entry) => join(CODEX_SKILLS_DIR, entry))
        .filter(isOwnedCodexSkill);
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
            .filter((entry) => {
                if (entry?._parax_source === HOOK_SOURCE) {
                    return true;
                }
                return (entry?.hooks ?? []).some((hook) => (
                    typeof hook.command === "string"
                    && hook.command.includes(CLAUDE_RUNTIME)
                    && hook.command.includes("/hosts/claude/hooks/")
                ));
            })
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
                const ownedBySource = entry?._parax_source === HOOK_SOURCE;
                const ownedByCommand = (entry?.hooks ?? []).some((hook) => (
                    typeof hook.command === "string"
                    && hook.command.includes(CLAUDE_RUNTIME)
                    && hook.command.includes("/hosts/claude/hooks/")
                ));
                return !(ownedBySource || ownedByCommand);
            });
            removed += entries.length - kept.length;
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
    if (child === parent) {
        return true;
    }
    const parentPrefix = parent.endsWith(sep) ? parent : `${parent}${sep}`;
    return child.startsWith(parentPrefix);
}

/**
 * 校验状态目录是否可由卸载器安全删除
 */
function assertSafeStateRoot(): void {
    const target = resolve(STATE_DIR);
    const parent = dirname(target);
    const paraxNamed = /^\.?parax(?:$|[-_.])/.test(basename(target));
    const protectedPaths = [
        resolve(HOME),
        resolve(CLAUDE_CONFIG_DIR),
        resolve(process.cwd()),
    ];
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
        const browserStateFile = join(project, "browser", "daemon.json");
        if (regularFile(browserStateFile)) {
            const state = readBrowserState(browserStateFile);
            if (state && verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
                daemons.push({
                    label: uiText("uninstall.browserDaemon", {project: entry.name}),
                    stateFile: browserStateFile,
                    /**
                     * 停止浏览器后台服务并移除状态文件
                     *
                     * @returns 停止操作完成后的 Promise
                     */
                    async stop(): Promise<void> {
                        await stopBrowserDaemon(state, true);
                        removeBrowserState(browserStateFile, state);
                    },
                });
            } else if (state && isBrowserProcessAlive(state.pid)) {
                console.error(uiText("uninstall.warning.unverifiedBrowser", {path: browserStateFile}));
            }
        }

        const designStateFile = join(project, "design-daemon.json");
        if (regularFile(designStateFile)) {
            const state = readDesignDaemonState(designStateFile);
            if (state && verifyDesignDaemonIdentity(state.pid, state.commandMarker)) {
                daemons.push({
                    label: uiText("uninstall.designDaemon", {project: entry.name}),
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
                                runtimeVersion: state.runtimeVersion,
                                controlToken: state.controlToken,
                                stateFile: designStateFile,
                                spawned: false,
                            },
                            force: true,
                        });
                    },
                });
            } else if (state && isDesignProcessAlive(state.pid)) {
                console.error(uiText("uninstall.warning.unverifiedDesign", {path: designStateFile}));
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
 * @returns 停止失败数量
 */
async function stopDaemons(daemons: readonly DaemonShutdown[]): Promise<number> {
    let failed = 0;
    for (const daemon of daemons) {
        try {
            await daemon.stop();
        } catch (error) {
            failed++;
            console.error(uiText("uninstall.warning.stopDaemon", {
                label: daemon.label,
                error: (error as Error).message,
            }));
        }
    }
    return failed;
}

/**
 * 收集归 ParaX 所有且可安全删除的目标
 *
 * @returns 去重后的删除目标路径
 */
function collectTargets(): string[] {
    const targets = [
        ...ownedClaudeSkills(),
        ...ownedCodexSkills(),
    ];
    if (isOwnedRuntime(CLAUDE_HOST)) {
        targets.push(CLAUDE_RUNTIME);
    }
    if (isOwnedRuntime(CODEX_HOST)) {
        targets.push(CODEX_RUNTIME);
    }
    if (isOwnedRuntimeRoot(LEGACY_CODEX_RUNTIME)) {
        targets.push(LEGACY_CODEX_RUNTIME);
    }
    if (!KEEP_STATE && existsSync(STATE_DIR)) {
        assertSafeStateRoot();
        targets.push(STATE_DIR);
    } else if (KEEP_STATE && existsSync(recoveryPaths().root)) {
        targets.push(recoveryPaths().root);
    }
    return [...new Set(targets)];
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

    const daemons = collectDaemons();
    const recovery = inspectClaudeRecovery();
    const legacyCodexOwned = isOwnedRuntimeRoot(LEGACY_CODEX_RUNTIME);
    const targets = collectTargets();
    let codexHooksPath = join(CODEX_HOME, "hooks.json");
    let codexHookCount = 0;
    try {
        const inspection = inspectCodexHooks(
            CODEX_RUNTIME,
            CODEX_HOME,
            [LEGACY_CODEX_RUNTIME],
        );
        codexHooksPath = inspection.path;
        codexHookCount = inspection.owned;
    } catch {
        // 配置损坏时仍继续移除能够确认所有权的其他目标
    }
    const hookCount = ownedHookCount() + codexHookCount;
    if (targets.length === 0 && hookCount === 0 && daemons.length === 0) {
        console.log(uiText("uninstall.nothing"));
        return;
    }

    const preview = daemons.map((daemon) => uiText("uninstall.stopDaemon", {
        label: daemon.label,
        path: daemon.stateFile,
    }));
    preview.push(...targets);
    if (legacyCodexOwned) {
        preview.push(uiText("uninstall.codexPlugin", {
            plugin: codexPluginId(LEGACY_CODEX_PLUGIN_IDENTITY),
        }));
    }
    if (hookCount > 0) {
        preview.push(uiText("uninstall.hooks", {
            count: String(hookCount),
        }));
    }
    if (existsSync(recoveryPaths().root)) {
        preview.push(uiText("uninstall.claudeRecovery", {
            sessions: String(recovery.sessions),
        }));
    }
    const interactive = !FORCE && Boolean(process.stdin.isTTY && process.stdout.isTTY);
    if (interactive) {
        intro(uiText("uninstall.title"));
        note(preview.join("\n"), uiText("uninstall.preview"));
    } else {
        console.log(uiText("uninstall.previewLead"));
        for (const line of preview) {
            console.log(`  ${line}`);
        }
    }

    if (!FORCE) {
        if (interactive) {
            const approved = await confirm({
                message: uiText("uninstall.confirm"),
                initialValue: false,
            });
            if (isCancel(approved) || approved !== true) {
                cancel(uiText("uninstall.aborted"));
                return;
            }
        } else {
            const reply = prompt(uiText("uninstall.confirmFallback")) ?? "";
            if (!/^y(es)?$/i.test(reply.trim())) {
                console.log(uiText("uninstall.aborted"));
                return;
            }
        }
    }

    const currentRecovery = inspectClaudeRecovery();
    if (currentRecovery.stale > 0 || currentRecovery.malformed > 0) {
        console.error(uiText("uninstall.recoveryUnsafe", {
            stale: String(currentRecovery.stale),
            malformed: String(currentRecovery.malformed),
        }));
        process.exitCode = 1;
        return;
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
        console.error(uiText("uninstall.recoveryFailed", {
            refused: String(recoveryStop.refused),
            unsafe: String(
                recoveryStop.stale
                + remainingRecovery.waiting
                + remainingRecovery.resuming
                + remainingRecovery.stale
                + remainingRecovery.malformed,
            ),
        }));
        process.exitCode = 1;
        return;
    }

    const daemonFailures = await stopDaemons(daemons);
    if (daemonFailures > 0) {
        console.error(uiText("uninstall.daemonsFailed", {
            count: String(daemonFailures),
        }));
        process.exitCode = 1;
        return;
    }

    let removed = 0;
    let failed = 0;
    if (legacyCodexOwned) {
        try {
            const result = removeCodexPlugin(
                LEGACY_CODEX_RUNTIME,
                LEGACY_CODEX_PLUGIN_IDENTITY,
                ROOT,
            );
            if (result.foreignRegistration) {
                throw new Error(
                    `Codex registration ${codexPluginId(LEGACY_CODEX_PLUGIN_IDENTITY)} is foreign and was preserved`,
                );
            }
            removed += Number(result.pluginRemoved) + Number(result.marketplaceRemoved);
        } catch (error) {
            console.error(uiText("uninstall.warning.remove", {
                path: `Codex plugin ${codexPluginId(LEGACY_CODEX_PLUGIN_IDENTITY)}`,
                error: (error as Error).message,
            }));
            console.error(uiText("uninstall.incomplete", {
                daemons: String(daemons.length),
                removed: String(removed),
                failed: "1",
            }));
            process.exitCode = 1;
            return;
        }
    }
    try {
        removed += removeOwnedHooks();
    } catch (error) {
        failed++;
        console.error(uiText("uninstall.warning.updateSettings", {
            path: CLAUDE_SETTINGS,
            error: (error as Error).message,
        }));
    }
    try {
        removed += removeCodexHooks(
            [CODEX_RUNTIME, LEGACY_CODEX_RUNTIME],
            CODEX_HOME,
        ).removed;
    } catch (error) {
        failed++;
        console.error(uiText("uninstall.warning.updateSettings", {
            path: codexHooksPath,
            error: (error as Error).message,
        }));
    }
    for (const target of targets) {
        try {
            rmSync(target, {recursive: true, force: true});
            removed++;
        } catch (error) {
            failed++;
            console.error(uiText("uninstall.warning.remove", {
                path: target,
                error: (error as Error).message,
            }));
        }
    }
    if (failed > 0) {
        console.error(uiText("uninstall.incomplete", {
            daemons: String(daemons.length),
            removed: String(removed),
            failed: String(failed),
        }));
        process.exitCode = 1;
        return;
    }
    const complete = uiText("uninstall.complete", {
        daemons: String(daemons.length),
        removed: String(removed),
    });
    const sourceKept = uiText("uninstall.sourceKept");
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
        console.error(uiText("uninstall.failed", {error: (error as Error).message}));
        process.exit(1);
    }
}
