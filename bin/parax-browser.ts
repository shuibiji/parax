#!/usr/bin/env bun
import {existsSync, readFileSync} from "node:fs";
import {homedir} from "node:os";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";

import {
    BROWSER_REQUEST_COMMANDS,
    parseBrowserRequest,
    type BrowserRequest,
} from "../lib/browser-commands.ts";
import {
    browserDaemonStatus,
    ensureBrowserDaemon,
    sendBrowserCommand,
    stopBrowserDaemon,
} from "../lib/browser-daemon-client.ts";
import {startBrowserDaemon} from "../lib/browser-daemon.ts";
import {BrowserManager} from "../lib/browser-manager.ts";
import {
    BROWSER_DAEMON_MARKER,
    browserPaths,
    readBrowserState,
    removeBrowserState,
} from "../lib/browser-state.ts";
import {deriveSlug} from "./parax-slug.ts";

export const BROWSER_COMMANDS = [
    ...BROWSER_REQUEST_COMMANDS,
    "status", "restart", "stop", "daemon-run",
] as const;
export type BrowserCommand = (typeof BROWSER_COMMANDS)[number];

export type BrowserLaunchOptions = {
    headless?: boolean;
    executablePath?: string;
    cdpEndpoint?: string;
    profileDir?: string;
};

export type ParsedBrowserArgv =
    | {
        ok: true;
        command: BrowserCommand;
        request?: BrowserRequest;
        force?: boolean;
        launch?: BrowserLaunchOptions;
        marker?: string;
    }
    | {ok: false; error: string};

const COMMAND_SET = new Set<string>(BROWSER_COMMANDS);
const BOOLEAN_FLAGS = new Set(["--force", "--headed", "--full-page", "--clear"]);
const VALUE_FLAGS = new Set([
    "--executable-path", "--cdp", "--profile", "--marker", "--widths", "--height", "--area",
]);
const LAUNCH_FLAGS = new Set(["--headed", "--executable-path", "--cdp", "--profile"]);

function parseInteger(value: string, field: string): number {
    if (!/^-?\d+$/.test(value)) {throw new Error(`${field} must be an integer`);}
    return Number(value);
}

function parseTokens(argv: readonly string[]): {
    positionals: string[];
    flags: Map<string, string | true>;
} {
    const positionals: string[] = [];
    const flags = new Map<string, string | true>();
    for (let index = 0; index < argv.length; index++) {
        const token = argv[index]!;
        if (!token.startsWith("--")) {
            positionals.push(token);
            continue;
        }
        if (!BOOLEAN_FLAGS.has(token) && !VALUE_FLAGS.has(token)) {
            throw new Error(`unknown flag '${token}'`);
        }
        if (flags.has(token)) {throw new Error(`${token} may only be specified once`);}
        if (BOOLEAN_FLAGS.has(token)) {
            flags.set(token, true);
            continue;
        }
        const value = argv[index + 1];
        if (!value || value.startsWith("--")) {throw new Error(`${token} requires a value`);}
        flags.set(token, value);
        index++;
    }
    return {positionals, flags};
}

function requireCount(command: string, values: string[], min: number, max = min): void {
    if (values.length < min || values.length > max) {
        const expected = min === max ? String(min) : `${min}-${max}`;
        throw new Error(`${command} expects ${expected} positional argument${max === 1 ? "" : "s"}`);
    }
}

function allowedFlags(command: string): Set<string> {
    const allowed = new Set<string>();
    if (BROWSER_REQUEST_COMMANDS.includes(command as never) || command === "restart" || command === "daemon-run") {
        for (const flag of LAUNCH_FLAGS) {allowed.add(flag);}
    }
    if (command === "stop") {allowed.add("--force");}
    if (command === "daemon-run") {allowed.add("--marker");}
    if (command === "screenshot") {allowed.add("--full-page");}
    if (command === "responsive") {
        allowed.add("--widths");
        allowed.add("--height");
    }
    if (command === "storage") {allowed.add("--area");}
    if (command === "console" || command === "network") {allowed.add("--clear");}
    return allowed;
}

function launchFrom(flags: Map<string, string | true>): BrowserLaunchOptions | undefined {
    const launch: BrowserLaunchOptions = {};
    if (flags.has("--headed")) {launch.headless = false;}
    const executablePath = flags.get("--executable-path");
    if (typeof executablePath === "string") {launch.executablePath = executablePath;}
    const cdpEndpoint = flags.get("--cdp");
    if (typeof cdpEndpoint === "string") {launch.cdpEndpoint = cdpEndpoint;}
    const profileDir = flags.get("--profile");
    if (typeof profileDir === "string") {launch.profileDir = profileDir;}
    return Object.keys(launch).length > 0 ? launch : undefined;
}

function requestFrom(
    command: string,
    positionals: string[],
    flags: Map<string, string | true>,
    env: Readonly<Record<string, string | undefined>>,
): BrowserRequest {
    const request: Record<string, unknown> = {command};
    switch (command) {
        case "open":
        case "goto":
            requireCount(command, positionals, 1);
            request.url = positionals[0];
            break;
        case "load-html":
        case "cookie-import":
            requireCount(command, positionals, 1);
            request.path = positionals[0];
            break;
        case "text":
        case "html":
            requireCount(command, positionals, 0, 1);
            if (positionals[0]) {request.target = positionals[0];}
            break;
        case "css":
            requireCount(command, positionals, 2);
            request.target = positionals[0];
            request.property = positionals[1];
            break;
        case "attrs":
        case "is":
        case "click":
        case "hover":
            requireCount(command, positionals, 1);
            request.target = positionals[0];
            break;
        case "js":
            requireCount(command, positionals, 1);
            request.script = positionals[0];
            break;
        case "fill":
        case "select":
        case "type":
            requireCount(command, positionals, 2);
            request.target = positionals[0];
            request.value = positionals[1];
            break;
        case "press":
            requireCount(command, positionals, 1);
            request.key = positionals[0];
            break;
        case "scroll":
            if (positionals.length !== 0 && positionals.length !== 2) {throw new Error("scroll expects zero or two positional arguments");}
            if (positionals.length === 2) {
                request.x = parseInteger(positionals[0]!, "x");
                request.y = parseInteger(positionals[1]!, "y");
            }
            break;
        case "wait":
            requireCount(command, positionals, 0, 1);
            if (positionals[0]) {request.ms = parseInteger(positionals[0], "ms");}
            break;
        case "console":
        case "network":
            requireCount(command, positionals, 0);
            if (flags.has("--clear")) {request.clear = true;}
            break;
        case "cookies":
            requireCount(command, positionals, 0);
            if (env.PARAX_BROWSER_VALUE_AUTHORIZED === "1") {request.valueAccessAuthorized = true;}
            break;
        case "storage":
            requireCount(command, positionals, 0);
            request.area = flags.get("--area") ?? "local";
            if (env.PARAX_BROWSER_VALUE_AUTHORIZED === "1") {request.valueAccessAuthorized = true;}
            break;
        case "viewport":
            if (positionals.length !== 0 && positionals.length !== 2) {throw new Error("viewport expects zero or two positional arguments");}
            if (positionals.length === 2) {
                request.width = parseInteger(positionals[0]!, "width");
                request.height = parseInteger(positionals[1]!, "height");
            }
            break;
        case "screenshot":
            requireCount(command, positionals, 1);
            request.path = positionals[0];
            if (flags.has("--full-page")) {request.fullPage = true;}
            break;
        case "responsive": {
            requireCount(command, positionals, 1);
            request.path = positionals[0];
            const widths = flags.get("--widths");
            if (typeof widths === "string") {request.widths = widths.split(",").map((value) => parseInteger(value, "width"));}
            const height = flags.get("--height");
            if (typeof height === "string") {request.height = parseInteger(height, "height");}
            break;
        }
        case "tab-new":
            requireCount(command, positionals, 0, 1);
            if (positionals[0]) {request.url = positionals[0];}
            break;
        case "tab-select":
            requireCount(command, positionals, 1);
            request.id = positionals[0];
            break;
        case "tab-close":
            requireCount(command, positionals, 0, 1);
            if (positionals[0]) {request.id = positionals[0];}
            break;
        case "cookie": {
            requireCount(command, positionals, 1);
            const separator = positionals[0]!.indexOf("=");
            if (separator <= 0) {throw new Error("cookie expects name=value");}
            request.name = positionals[0]!.slice(0, separator);
            request.value = positionals[0]!.slice(separator + 1);
            break;
        }
        case "header":
            requireCount(command, positionals, 2);
            request.name = positionals[0];
            request.value = positionals[1];
            if (env.PARAX_BROWSER_VALUE_AUTHORIZED === "1") {request.valueAccessAuthorized = true;}
            break;
        case "useragent":
            requireCount(command, positionals, 1);
            request.value = positionals[0];
            break;
        case "upload":
            requireCount(command, positionals, 2);
            request.target = positionals[0];
            request.path = positionals[1];
            break;
        case "download":
            requireCount(command, positionals, 2);
            request.url = positionals[0];
            request.path = positionals[1];
            break;
        case "dialog-accept":
            requireCount(command, positionals, 0, 1);
            if (positionals[0]) {request.value = positionals[0];}
            break;
        case "handoff":
            requireCount(command, positionals, 0, 1);
            if (positionals[0]) {request.message = positionals[0];}
            break;
        default:
            requireCount(command, positionals, 0);
    }
    return parseBrowserRequest(request);
}

export function parseBrowserArgv(
    argv: readonly string[],
    env: Readonly<Record<string, string | undefined>> = process.env,
): ParsedBrowserArgv {
    const command = argv[0] ?? "";
    if (!COMMAND_SET.has(command)) {return {ok: false, error: `Unknown browser command: ${command}`};}
    try {
        const parsed = parseTokens(argv.slice(1));
        const allowed = allowedFlags(command);
        for (const flag of parsed.flags.keys()) {
            if (!allowed.has(flag)) {throw new Error(`${flag} is not valid for ${command}`);}
        }
        const launch = launchFrom(parsed.flags);
        if (command === "status") {
            requireCount(command, parsed.positionals, 0);
            return {ok: true, command};
        }
        if (command === "stop") {
            requireCount(command, parsed.positionals, 0);
            return {ok: true, command, force: parsed.flags.has("--force")};
        }
        if (command === "restart") {
            requireCount(command, parsed.positionals, 0);
            return {ok: true, command, launch};
        }
        if (command === "daemon-run") {
            requireCount(command, parsed.positionals, 0);
            const marker = parsed.flags.get("--marker");
            if (marker !== BROWSER_DAEMON_MARKER) {throw new Error("daemon-run requires the browser daemon marker");}
            return {ok: true, command, launch, marker};
        }
        return {
            ok: true,
            command: command as BrowserCommand,
            request: requestFrom(command, parsed.positionals, parsed.flags, env),
            launch,
        };
    } catch (error) {
        return {ok: false, error: (error as Error).message};
    }
}

function packageVersion(runtimeRoot: string): string {
    try {
        const value = JSON.parse(readFileSync(join(runtimeRoot, "package.json"), "utf8")) as {version?: unknown};
        if (typeof value.version === "string" && value.version.trim()) {return value.version.trim();}
    } catch {}
    return "unknown";
}

function repositoryRoot(): string {
    const result = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], {stdout: "pipe", stderr: "pipe"});
    return result.exitCode === 0 ? resolve(result.stdout.toString().trim()) : resolve(process.cwd());
}

function runtimeContext(): {
    stateRoot: string;
    slug: string;
    runtimeRoot: string;
    runtimeVersion: string;
    repoRoot: string;
} {
    const runtimeRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
    return {
        stateRoot: resolve(process.env.PARAX_STATE_ROOT ?? join(homedir(), ".parax")),
        slug: process.env.PARAX_PROJECT_SLUG ?? process.env.SLUG ?? deriveSlug(),
        runtimeRoot,
        runtimeVersion: packageVersion(runtimeRoot),
        repoRoot: resolve(process.env.PARAX_BROWSER_REPO_ROOT ?? repositoryRoot()),
    };
}

function daemonEnv(
    context: ReturnType<typeof runtimeContext>,
    launch?: BrowserLaunchOptions,
): Record<string, string> {
    return {
        PARAX_BROWSER_REPO_ROOT: context.repoRoot,
        PARAX_BROWSER_HEADLESS: launch?.headless === false ? "0" : "1",
        ...(launch?.executablePath ? {PARAX_BROWSER_EXECUTABLE_PATH: launch.executablePath} : {}),
        ...(launch?.cdpEndpoint ? {PARAX_BROWSER_CDP_ENDPOINT: launch.cdpEndpoint} : {}),
        ...(launch?.profileDir ? {PARAX_CHROMIUM_PROFILE: launch.profileDir} : {}),
    };
}

async function main(argv: readonly string[]): Promise<void> {
    const parsed = parseBrowserArgv(argv);
    if (!parsed.ok) {throw new Error(parsed.error);}
    const context = runtimeContext();
    const common = {
        stateRoot: context.stateRoot,
        slug: context.slug,
        runtimeRoot: context.runtimeRoot,
        runtimeVersion: context.runtimeVersion,
    };
    const paths = browserPaths(context.stateRoot, context.slug);

    if (parsed.command === "status") {
        console.log(JSON.stringify(await browserDaemonStatus(common)));
        return;
    }
    if (parsed.command === "daemon-run") {
        const launch = parsed.launch ?? {
            headless: process.env.PARAX_BROWSER_HEADLESS !== "0",
            executablePath: process.env.PARAX_BROWSER_EXECUTABLE_PATH,
            cdpEndpoint: process.env.PARAX_BROWSER_CDP_ENDPOINT,
            profileDir: process.env.PARAX_CHROMIUM_PROFILE,
        };
        const repoRoot = resolve(process.env.PARAX_BROWSER_REPO_ROOT ?? context.repoRoot);
        const daemonPaths = browserPaths(context.stateRoot, context.slug, launch.profileDir);
        const manager = new BrowserManager({
            slug: context.slug,
            paths: daemonPaths,
            headless: launch.headless,
            executablePath: launch.executablePath,
            cdpEndpoint: launch.cdpEndpoint,
            allowedDirectories: [
                repoRoot,
                paths.browserDir,
                join(context.stateRoot, "projects", context.slug, "design-audits"),
                join(context.stateRoot, "projects", context.slug, "qa-runs"),
            ],
        });
        await manager.start();
        startBrowserDaemon({
            slug: context.slug,
            stateFile: paths.daemonFile,
            runtimeVersion: context.runtimeVersion,
            manager,
            logPath: paths.logFile,
        });
        await new Promise(() => undefined);
        return;
    }
    if (parsed.command === "stop") {
        const state = readBrowserState(paths.daemonFile);
        if (!state) {
            console.log(JSON.stringify({ok: true, running: false, slug: context.slug}));
            return;
        }
        await stopBrowserDaemon(state, parsed.force);
        removeBrowserState(paths.daemonFile);
        console.log(JSON.stringify({ok: true, stopped: true}));
        return;
    }
    if (parsed.command === "restart") {
        const old = readBrowserState(paths.daemonFile);
        if (old) {await stopBrowserDaemon(old, true);}
        const state = await ensureBrowserDaemon({...common, daemonEnv: daemonEnv(context, parsed.launch)});
        console.log(JSON.stringify({ok: true, restarted: true, pid: state.pid, port: state.port}));
        return;
    }
    if (parsed.launch && readBrowserState(paths.daemonFile)) {
        throw new Error("Browser launch options require 'restart' while a daemon is already running");
    }
    const state = await ensureBrowserDaemon({...common, daemonEnv: daemonEnv(context, parsed.launch)});
    const result = await sendBrowserCommand(state, parsed.request!);
    console.log(JSON.stringify({ok: true, command: parsed.command, result}));
}

if (import.meta.main) {
    main(process.argv.slice(2)).catch((error) => {
        console.error((error as Error).message);
        process.exitCode = 1;
    });
}
