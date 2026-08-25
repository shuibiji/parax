#!/usr/bin/env bun
/**
 * @fileoverview parax 自管安装卸载器。
 *
 * 用法:
 *   parax uninstall               预览后确认
 *   parax uninstall --force       不问直接删
 *   parax uninstall --keep-state  删除运行时、技能和 hooks，保留状态数据
 *
 * 只删除能证明归 parax 所有的对象：自管运行时、指向自管/旧 parax 包的技能链接、
 * 带 `_parax_source` 的 settings hook，以及 Codex 的 parax 运行时和生成技能链接。
 * `parax-*` 前缀本身不是所有权。
 */
import {
    copyFileSync,
    existsSync,
    lstatSync,
    readFileSync,
    readlinkSync,
    readdirSync,
    rmSync,
} from "node:fs";
import {basename, dirname, join, resolve, sep} from "node:path";
import {homedir} from "node:os";
import {stopBrowserDaemon} from "../lib/browser-daemon-client.ts";
import {
    isProcessAlive as isBrowserProcessAlive,
    readBrowserState,
    removeBrowserState,
    verifyBrowserProcessIdentity,
} from "../lib/browser-state.ts";
import {stopDesignDaemon} from "../lib/design-daemon-client.ts";
import {
    isProcessAlive as isDesignProcessAlive,
    readDesignDaemonState,
    verifyDesignDaemonIdentity,
} from "../lib/design-daemon-state.ts";
import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {
    isOwnedRuntime,
    readParaxPackageName,
} from "../lib/runtime-ownership.ts";
import {ALL_HOST_CONFIGS, getHostConfig} from "../hosts/index.ts";
import {validateAllConfigs} from "../scripts/host-config.ts";

const UNINSTALL_FLAGS = ["--force", "--keep-state", "--help", "-h"] as const;
const HOOK_SOURCE = "parax-npm-setup";
const ARGS = process.argv.slice(2);
const UNKNOWN = ARGS.filter((arg) => !(UNINSTALL_FLAGS as readonly string[]).includes(arg));

if (UNKNOWN.length > 0) {
    process.stderr.write(
        `parax-uninstall: unknown argument "${UNKNOWN[0]}" (accepts ${UNINSTALL_FLAGS.join(" | ")})\n`,
    );
    process.exit(2);
}
if (ARGS.includes("--help") || ARGS.includes("-h")) {
    process.stdout.write(
        "Usage: parax uninstall [--force] [--keep-state]\n\n" +
        "  --force       delete without the confirmation preview\n" +
        "  --keep-state  preserve parax plans, ledgers, learnings, and preferences\n\n" +
        "This command leaves the global npm package or Git source checkout in place.\n",
    );
    process.exit(0);
}

const FORCE = ARGS.includes("--force");
const KEEP_STATE = ARGS.includes("--keep-state");
const HOME = homedir();
const STATE_DIR = process.env["PARAX_STATE_ROOT"] ?? join(HOME, ".parax");
const CLAUDE_CONFIG_DIR = process.env["CLAUDE_CONFIG_DIR"] ?? join(HOME, ".claude");
const CLAUDE_SKILLS_DIR = join(CLAUDE_CONFIG_DIR, "skills");
const CLAUDE_SETTINGS = join(CLAUDE_CONFIG_DIR, "settings.json");
const CLAUDE_HOST = getHostConfig("claude");
const CODEX_HOST = getHostConfig("codex");
const CLAUDE_RUNTIME = join(HOME, CLAUDE_HOST.globalRoot);
const CODEX_RUNTIME = join(HOME, CODEX_HOST.globalRoot);

interface HookEntry {
    _parax_source?: string;
    [key: string]: unknown;
}
interface ClaudeSettings {
    hooks?: Record<string, HookEntry[]>;
    [key: string]: unknown;
}

interface DaemonShutdown {
    label: string;
    stateFile: string;
    stop(): Promise<void>;
}

function linkedSource(path: string): string | null {
    try {
        return lstatSync(path).isSymbolicLink()
            ? resolve(dirname(path), readlinkSync(path))
            : null;
    } catch {
        return null;
    }
}

function isCurrentClaudeSkill(path: string): boolean {
    const source = linkedSource(path);
    const canonical = join(CLAUDE_RUNTIME, "claude-skills");
    return source !== null
        && isOwnedRuntime(CLAUDE_HOST)
        && (source === canonical || source.startsWith(`${canonical}/`));
}

function isLegacyClaudeSkill(path: string): boolean {
    const skillMd = join(path, "SKILL.md");
    const source = linkedSource(skillMd);
    if (!source) {
        return false;
    }
    const match = source.match(/^(.*)[/\\]skills[/\\][^/\\]+[/\\]SKILL\.md$/);
    return Boolean(match && readParaxPackageName(match[1]!) !== null);
}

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

function ownedClaudeSkills(): string[] {
    if (!existsSync(CLAUDE_SKILLS_DIR)) {
        return [];
    }
    return readdirSync(CLAUDE_SKILLS_DIR)
        .filter((entry) => entry === "parax" || entry.startsWith("parax-"))
        .map((entry) => join(CLAUDE_SKILLS_DIR, entry))
        .filter((path) => isCurrentClaudeSkill(path) || isLegacyClaudeSkill(path));
}

function ownedCodexSkills(): string[] {
    const parent = resolve(CODEX_RUNTIME, "..");
    if (!existsSync(parent)) {
        return [];
    }
    return readdirSync(parent)
        .filter((entry) => entry.startsWith("parax-") && entry !== "parax")
        .map((entry) => join(parent, entry))
        .filter(isOwnedCodexSkill);
}

function ownedHookCount(): number {
    if (!existsSync(CLAUDE_SETTINGS)) {
        return 0;
    }
    try {
        const settings = JSON.parse(readFileSync(CLAUDE_SETTINGS, "utf8")) as ClaudeSettings;
        return Object.values(settings.hooks ?? {})
            .flat()
            .filter((entry) => entry?._parax_source === HOOK_SOURCE)
            .length;
    } catch {
        return 0;
    }
}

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
            const kept = entries.filter((entry) => entry?._parax_source !== HOOK_SOURCE);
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
        writeFileAtomic(CLAUDE_SETTINGS, JSON.stringify(settings, null, 2) + "\n");
        return removed;
    });
}

function pathContains(parent: string, child: string): boolean {
    return child === parent || child.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);
}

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

function regularFile(path: string): boolean {
    try {
        return lstatSync(path).isFile();
    } catch {
        return false;
    }
}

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
                    label: `Browser daemon for ${entry.name}`,
                    stateFile: browserStateFile,
                    async stop(): Promise<void> {
                        await stopBrowserDaemon(state, true);
                        removeBrowserState(browserStateFile);
                    },
                });
            } else if (state && isBrowserProcessAlive(state.pid)) {
                console.error(`  warning: skipped unverified Browser daemon state ${browserStateFile}`);
            }
        }

        const designStateFile = join(project, "design-daemon.json");
        if (regularFile(designStateFile)) {
            const state = readDesignDaemonState(designStateFile);
            if (state && verifyDesignDaemonIdentity(state.pid, state.commandMarker)) {
                daemons.push({
                    label: `Design daemon for ${entry.name}`,
                    stateFile: designStateFile,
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
                console.error(`  warning: skipped unverified Design daemon state ${designStateFile}`);
            }
        }
    }
    return daemons;
}

function regularDirectory(path: string): boolean {
    try {
        return lstatSync(path).isDirectory();
    } catch {
        return false;
    }
}

async function stopDaemons(daemons: readonly DaemonShutdown[]): Promise<number> {
    let failed = 0;
    for (const daemon of daemons) {
        try {
            await daemon.stop();
        } catch (error) {
            failed++;
            console.error(`  warning: could not stop ${daemon.label}: ${(error as Error).message}`);
        }
    }
    return failed;
}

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
    if (!KEEP_STATE && existsSync(STATE_DIR)) {
        assertSafeStateRoot();
        targets.push(STATE_DIR);
    }
    return [...new Set(targets)];
}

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
    const targets = collectTargets();
    const hookCount = ownedHookCount();
    if (targets.length === 0 && hookCount === 0 && daemons.length === 0) {
        console.log("Nothing to remove — parax is not installed.");
        return;
    }

    console.log("This will remove parax from your system:");
    for (const daemon of daemons) {
        console.log(`  stop ${daemon.label} (${daemon.stateFile})`);
    }
    for (const target of targets) {
        console.log(`  ${target}`);
    }
    if (hookCount > 0) {
        console.log(`  ${hookCount} owned Claude settings hook entries`);
    }

    if (!FORCE) {
        const reply = prompt("Continue? [y/N]") ?? "";
        if (!/^y(es)?$/i.test(reply.trim())) {
            console.log("Aborted.");
            return;
        }
    }

    const daemonFailures = await stopDaemons(daemons);
    if (daemonFailures > 0) {
        console.error(
            `No files were removed because ${daemonFailures} verified daemon(s) did not stop.`,
        );
        process.exitCode = 1;
        return;
    }

    let removed = 0;
    let failed = 0;
    try {
        removed += removeOwnedHooks();
    } catch (error) {
        failed++;
        console.error(`  warning: could not update ${CLAUDE_SETTINGS}: ${(error as Error).message}`);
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
            `Stopped: ${daemons.length} daemons. Removed: ${removed} owned entries. ` +
            `parax uninstall incomplete: ${failed} operation(s) failed.`,
        );
        process.exitCode = 1;
        return;
    }
    console.log(
        `Stopped: ${daemons.length} daemons. Removed: ${removed} owned entries. ` +
        "parax runtime integration uninstalled.",
    );
    console.log("The npm package or Git source checkout was not removed.");
}

if (import.meta.main) {
    try {
        await main();
    } catch (error) {
        console.error(`parax uninstall failed: ${(error as Error).message}`);
        process.exit(1);
    }
}
