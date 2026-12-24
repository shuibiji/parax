#!/usr/bin/env bun
/**
 * @fileoverview 解析浏览器命令并管理项目级浏览器守护进程
 */
import {readFileSync} from "node:fs";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {chromium} from "playwright";

import {QA_RUNS_DIR} from "../lib/artifacts/qa-artifact.ts";
import {
    BROWSER_REQUEST_COMMANDS,
    parseBrowserRequest,
    type BrowserRequest,
} from "../lib/browser/browser-commands.ts";
import {
    browserDaemonPaths,
    browserDaemonStatus,
    ensureBrowserDaemon,
    sendBrowserCommand,
    stopBrowserDaemon,
} from "../lib/browser/browser-daemon-client.ts";
import {startBrowserDaemon} from "../lib/browser/browser-daemon.ts";
import {probeBrowserCapability, resolveBrowserExecutablePath} from "../lib/browser/browser-chromium.ts";
import {shouldSpawnBrowserXvfb, spawnBrowserXvfb} from "../lib/browser/browser-xvfb.ts";
import {BrowserManager} from "../lib/browser/browser-manager.ts";
import {
    BROWSER_DAEMON_MARKER,
    BROWSER_LAUNCH_ENV,
    BROWSER_REPO_ROOT_ENV,
    acquireBrowserProfileLock,
    browserProfileOwner,
    readBrowserState,
    resolveBrowserProfileDir,
    removeBrowserState,
    removeStaleBrowserState,
} from "../lib/browser/browser-state.ts";
import {PARAX_ENV, deriveSlug, paraxStateRoot} from "../lib/config/settings.ts";
import {gitOutput} from "../lib/git.ts";

const {CDP_ENDPOINT, EXECUTABLE_PATH, HEADLESS, CHROMIUM_PROFILE} = BROWSER_LAUNCH_ENV;

// 浏览器 CLI 支持的命令
export const BROWSER_COMMANDS = [
    ...BROWSER_REQUEST_COMMANDS,
    "status",
    "restart",
    "stop",
    "daemon-run",
] as const;

// 浏览器 CLI 命令类型
type BrowserCommand = (typeof BROWSER_COMMANDS)[number];

// 浏览器启动选项
interface BrowserLaunchOptions {
    headless?: boolean;
    executablePath?: string;
    cdpEndpoint?: string;
    profileDir?: string;
}

// 浏览器命令行解析结果
type ParsedBrowserArgv =
    | {
        ok: true;
        command: BrowserCommand;
        request?: BrowserRequest;
        force?: boolean;
        launch?: BrowserLaunchOptions;
        marker?: string;
    }
    | {ok: false; error: string};

// 允许携带启动选项的浏览器请求命令
const REQUEST_COMMAND_SET = new Set<string>(BROWSER_REQUEST_COMMANDS);
// 不携带值的命令行旗标
const BOOLEAN_FLAGS = new Set(["--force", "--headed", "--full-page", "--clear"]);
// 控制浏览器启动方式的旗标
const LAUNCH_FLAGS = new Set(["--headed", "--executable-path", "--cdp", "--profile"]);

/**
 * 解析命令行中的整数字段
 *
 * @param value 待解析的文本
 * @param field 用于报错的字段名
 * @returns 解析后的整数
 */
function parseInteger(value: string, field: string): number {
    if (!/^-?\d+$/.test(value)) {
        throw new Error(`${field} must be an integer`);
    }
    return Number(value);
}

/**
 * 判断 CSS 属性之后是否只剩完整的启动选项
 * @param argv 命令参数
 * @param index 后续参数的起点
 * @param allowed 当前命令允许的旗标
 */
function onlyFlagsRemain(argv: readonly string[], index: number, allowed: Set<string>): boolean {
    for (; index < argv.length; index++) {
        const flag = argv[index]!;
        if (!allowed.has(flag)) {
            return false;
        }
        if (!BOOLEAN_FLAGS.has(flag)) {
            const value = argv[++index];
            if (!value || value.startsWith("--")) {
                return false;
            }
        }
    }
    return true;
}

/**
 * 将命令参数拆分为位置参数和旗标
 *
 * @param command 浏览器命令名
 * @param argv 待解析的命令参数
 * @returns 位置参数与旗标映射
 */
function parseTokens(command: string, argv: readonly string[]): {
    positionals: string[];
    flags: Map<string, string | true>;
} {
    const positionals: string[] = [];
    const flags = new Map<string, string | true>();
    const allowed = allowedFlags(command);
    for (let index = 0; index < argv.length; index++) {
        const token = argv[index]!;
        if (token === "--") {
            positionals.push(...argv.slice(index + 1));
            break;
        }
        if (!allowed.has(token) || (command === "css" && positionals.length === 1 && onlyFlagsRemain(argv, index + 1, allowed))) {
            positionals.push(token);
            continue;
        }
        if (flags.has(token)) {
            throw new Error(`${token} may only be specified once`);
        }
        if (BOOLEAN_FLAGS.has(token)) {
            flags.set(token, true);
            continue;
        }
        const value = argv[index + 1];
        if (!value || value.startsWith("--")) {
            throw new Error(`${token} requires a value`);
        }
        flags.set(token, value);
        index++;
    }
    return {positionals, flags};
}

/**
 * 校验位置参数数量
 *
 * @param command 用于报错的命令名
 * @param values 位置参数
 * @param min 最少参数数目
 * @param max 最多参数数目
 */
function requireCount(command: string, values: string[], min: number, max = min): void {
    if (values.length < min || values.length > max) {
        const expected = min === max ? String(min) : `${min}-${max}`;
        throw new Error(`${command} expects ${expected} positional argument${max === 1 ? "" : "s"}`);
    }
}

/**
 * 返回指定命令允许使用的旗标
 *
 * @param command 浏览器命令名
 * @returns 允许的旗标集合
 */
function allowedFlags(command: string): Set<string> {
    const allowed = new Set<string>();
    if (
        REQUEST_COMMAND_SET.has(command)
        || command === "restart"
        || command === "daemon-run"
    ) {
        for (const flag of LAUNCH_FLAGS) {
            allowed.add(flag);
        }
    }
    if (command === "stop") {
        allowed.add("--force");
    }
    if (command === "daemon-run") {
        allowed.add("--marker");
    }
    if (command === "screenshot") {
        allowed.add("--full-page");
    }
    if (command === "responsive") {
        allowed.add("--widths");
        allowed.add("--height");
    }
    if (command === "storage") {
        allowed.add("--area");
    }
    if (command === "console" || command === "network") {
        allowed.add("--clear");
    }
    return allowed;
}

/**
 * 从旗标构造浏览器启动选项
 *
 * @param flags 已解析的旗标
 * @returns 有启动配置时返回选项，否则返回未定义
 */
function launchFrom(flags: Map<string, string | true>): BrowserLaunchOptions | undefined {
    const launch: BrowserLaunchOptions = {};
    if (flags.has("--headed")) {
        launch.headless = false;
    }
    const executablePath = flags.get("--executable-path");
    if (typeof executablePath === "string") {
        launch.executablePath = executablePath;
    }
    const cdpEndpoint = flags.get("--cdp");
    if (typeof cdpEndpoint === "string") {
        launch.cdpEndpoint = cdpEndpoint;
    }
    const profileDir = flags.get("--profile");
    if (typeof profileDir === "string") {
        launch.profileDir = profileDir;
    }
    return Object.keys(launch).length > 0 ? launch : undefined;
}

/**
 * 根据命令参数构造浏览器请求
 *
 * @param command 浏览器命令名
 * @param positionals 位置参数
 * @param flags 已解析的旗标
 * @param env 用于授权敏感值访问的环境变量
 * @returns 校验后的浏览器请求
 */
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
            if (positionals[0]) {
                request.target = positionals[0];
            }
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
            if (positionals.length !== 0 && positionals.length !== 2) {
                throw new Error("scroll expects zero or two positional arguments");
            }
            if (positionals.length === 2) {
                request.x = parseInteger(positionals[0]!, "x");
                request.y = parseInteger(positionals[1]!, "y");
            }
            break;
        case "wait":
            requireCount(command, positionals, 0, 1);
            if (positionals[0]) {
                request.ms = parseInteger(positionals[0], "ms");
            }
            break;
        case "console":
        case "network":
            requireCount(command, positionals, 0);
            if (flags.has("--clear")) {
                request.clear = true;
            }
            break;
        case "cookies":
            requireCount(command, positionals, 0);
            if (env.PARAX_BROWSER_VALUE_AUTHORIZED === "1") {
                request.valueAccessAuthorized = true;
            }
            break;
        case "storage":
            requireCount(command, positionals, 0);
            request.area = flags.get("--area") ?? "local";
            if (env.PARAX_BROWSER_VALUE_AUTHORIZED === "1") {
                request.valueAccessAuthorized = true;
            }
            break;
        case "viewport":
            if (positionals.length !== 0 && positionals.length !== 2) {
                throw new Error("viewport expects zero or two positional arguments");
            }
            if (positionals.length === 2) {
                request.width = parseInteger(positionals[0]!, "width");
                request.height = parseInteger(positionals[1]!, "height");
            }
            break;
        case "screenshot":
            requireCount(command, positionals, 1);
            request.path = positionals[0];
            if (flags.has("--full-page")) {
                request.fullPage = true;
            }
            break;
        case "responsive": {
            requireCount(command, positionals, 1);
            request.path = positionals[0];
            const widths = flags.get("--widths");
            if (typeof widths === "string") {
                request.widths = widths.split(",").map(
                    (value) => parseInteger(value, "width"),
                );
            }
            const height = flags.get("--height");
            if (typeof height === "string") {
                request.height = parseInteger(height, "height");
            }
            break;
        }
        case "tab-new":
            requireCount(command, positionals, 0, 1);
            if (positionals[0]) {
                request.url = positionals[0];
            }
            break;
        case "tab-select":
            requireCount(command, positionals, 1);
            request.id = positionals[0];
            break;
        case "tab-close":
            requireCount(command, positionals, 0, 1);
            if (positionals[0]) {
                request.id = positionals[0];
            }
            break;
        case "cookie": {
            requireCount(command, positionals, 1);
            const separator = positionals[0]!.indexOf("=");
            if (separator <= 0) {
                throw new Error("cookie expects name=value");
            }
            request.name = positionals[0]!.slice(0, separator);
            request.value = positionals[0]!.slice(separator + 1);
            break;
        }
        case "header":
            requireCount(command, positionals, 2);
            request.name = positionals[0];
            request.value = positionals[1];
            if (env.PARAX_BROWSER_VALUE_AUTHORIZED === "1") {
                request.valueAccessAuthorized = true;
            }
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
            if (positionals.length) {
                request.value = positionals[0];
            }
            break;
        case "handoff":
            requireCount(command, positionals, 0, 1);
            if (positionals[0]) {
                request.message = positionals[0];
            }
            break;
        default:
            requireCount(command, positionals, 0);
    }
    return parseBrowserRequest(request);
}

/**
 * 解析浏览器 CLI 参数
 *
 * @param argv 命令参数
 * @param env 用于授权敏感值访问的环境变量
 * @returns 成功时返回命令数据，失败时返回错误信息
 */
export function parseBrowserArgv(
    argv: readonly string[],
    env: Readonly<Record<string, string | undefined>> = process.env,
): ParsedBrowserArgv {
    const command = BROWSER_COMMANDS.find(name => name === argv[0]);
    if (!command) {
        return {ok: false, error: `Unknown browser command: ${argv[0] ?? ""}`};
    }
    try {
        const parsed = parseTokens(command, argv.slice(1));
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
            if (marker !== BROWSER_DAEMON_MARKER) {
                return {ok: false, error: "daemon-run requires the browser daemon marker"};
            }
            return {ok: true, command, launch, marker};
        }
        return {
            ok: true,
            command,
            request: requestFrom(command, parsed.positionals, parsed.flags, env),
            launch,
        };
    } catch (error) {
        return {ok: false, error: (error as Error).message};
    }
}

/**
 * 读取当前运行时的包版本
 *
 * @param runtimeRoot 运行时目录
 * @returns 包版本，无法读取时返回 unknown
 */
function packageVersion(runtimeRoot: string): string {
    try {
        const value = JSON.parse(
            readFileSync(join(runtimeRoot, "package.json"), "utf8"),
        ) as {version?: unknown};
        if (typeof value.version === "string" && value.version.trim()) {
            return value.version.trim();
        }
    } catch {
        // 包清单不可读时返回 unknown
    }
    return "unknown";
}

/**
 * 获取当前仓库最上层目录
 *
 * @returns Git 仓库最上层目录，无法识别时返回当前目录
 */
function repositoryRoot(): string {
    return resolve(gitOutput(["rev-parse", "--show-toplevel"]) ?? process.cwd());
}

/**
 * 汇总浏览器守护进程所需的运行时上下文
 *
 * @returns 状态目录、项目标识、运行时信息和仓库目录
 */
function runtimeContext(): {
    stateRoot: string;
    slug: string;
    runtimeRoot: string;
    runtimeVersion: string;
    repoRoot: string;
} {
    const runtimeRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
    return {
        stateRoot: paraxStateRoot(),
        slug: process.env[PARAX_ENV.PROJECT_SLUG]?.trim() || process.env.SLUG?.trim() || deriveSlug(),
        runtimeRoot,
        runtimeVersion: packageVersion(runtimeRoot),
        repoRoot: resolve(process.env[BROWSER_REPO_ROOT_ENV] ?? repositoryRoot()),
    };
}

/**
 * 构造启动浏览器守护进程时使用的环境变量
 *
 * @param context 当前运行时上下文
 * @param launch 可选的浏览器启动配置
 * @returns 守护进程环境变量
 */
function daemonEnv(
    context: ReturnType<typeof runtimeContext>,
    launch?: BrowserLaunchOptions,
): Record<string, string> {
    const executable = (launch?.executablePath ?? process.env[EXECUTABLE_PATH])?.trim();
    const endpoint = launch?.cdpEndpoint ?? (launch?.executablePath ? "" : process.env[CDP_ENDPOINT]);
    const profile = launch?.profileDir?.trim() || process.env[CHROMIUM_PROFILE]?.trim();
    const headless = launch?.headless === false ? "0" : process.env[HEADLESS];
    return {
        [BROWSER_REPO_ROOT_ENV]: context.repoRoot,
        ...(endpoint !== undefined ? {[CDP_ENDPOINT]: endpoint} : {}),
        ...(executable !== undefined ? {[EXECUTABLE_PATH]: executable && resolve(executable)} : {}),
        ...(headless ? {[HEADLESS]: headless} : {}),
        ...(profile ? {[CHROMIUM_PROFILE]: resolveBrowserProfileDir(context.stateRoot, profile)} : {}),
    };
}

/**
 * 读取当前浏览器能力状态
 * @param context 当前运行时上下文
 * @param launch 可选的浏览器启动配置
 * @returns 浏览器能力状态
 */
function browserCapability(
    context: ReturnType<typeof runtimeContext>,
    launch?: BrowserLaunchOptions,
): ReturnType<typeof probeBrowserCapability> {
    return probeBrowserCapability(context.runtimeRoot, {
        ...process.env,
        ...daemonEnv(context, launch),
    });
}

/**
 * 拒绝执行缺少运行依赖的浏览器动作
 * @param context 当前运行时上下文
 * @param launch 可选的浏览器启动配置
 */
function requireBrowserCapability(
    context: ReturnType<typeof runtimeContext>,
    launch?: BrowserLaunchOptions,
): void {
    const capability = browserCapability(context, launch);
    if (!capability.available) {
        throw new Error(
            `${capability.reason}. Run parax setup to install Playwright Chromium.`,
        );
    }
}

/**
 * 分派浏览器 CLI 命令并输出结果
 *
 * @param argv 命令参数
 * @returns 命令完成后的空结果
 */
async function main(argv: readonly string[]): Promise<void> {
    const parsed = parseBrowserArgv(argv);
    if (!parsed.ok) {
        throw new Error(parsed.error);
    }
    const context = runtimeContext();
    const env = daemonEnv(context, parsed.launch);
    const common = {
        daemonEnv: env,
        stateRoot: context.stateRoot,
        slug: context.slug,
        runtimeRoot: context.runtimeRoot,
        runtimeVersion: context.runtimeVersion,
    };
    if (parsed.command === "status") {
        const daemon = await browserDaemonStatus(common);
        if (process.env.PARAX_BROWSER_DAEMON_ONLY === "1") {
            console.log(JSON.stringify(daemon));
            return;
        }
        const running = daemon.running === true;
        let capability: ReturnType<typeof probeBrowserCapability>;
        if (running) {
            capability = {available: true, reason: "browser daemon is running"};
        } else {
            capability = browserCapability(context);
        }
        console.log(JSON.stringify({...capability, ...daemon}));
        return;
    }
    if (parsed.request) {
        const request = parsed.request;
        if (typeof request.path === "string") {
            request.path = resolve(process.cwd(), request.path);
        }
        const state = await ensureBrowserDaemon({
            ...common,
            existingOnly: parsed.command === "state" || parsed.command === "resume" || (!env[CDP_ENDPOINT] && (
                ["tabs", "snapshot", "accessibility", "text", "links", "forms", "css", "is", "perf"].includes(parsed.command)
                || (parsed.command === "viewport" && request.width === undefined))),
            beforeStart: () => requireBrowserCapability(context, parsed.launch),
        });
        const result = await sendBrowserCommand(state, request);
        console.log(JSON.stringify({ok: true, command: parsed.command, result}));
        return;
    }
    const paths = browserDaemonPaths(common);
    if (parsed.command === "daemon-run") {
        const executablePath = resolveBrowserExecutablePath({env});
        const manager = new BrowserManager({
            paths,
            headless: env[HEADLESS] !== "0",
            executablePath,
            cdpEndpoint: env[CDP_ENDPOINT],
            allowedDirectories: [
                context.repoRoot,
                paths.browserDir,
                join(context.stateRoot, "projects", context.slug, "designs"),
                join(context.stateRoot, "projects", context.slug, QA_RUNS_DIR),
            ],
        });
        try {
            await manager.start();
            startBrowserDaemon({
                slug: context.slug,
                stateFile: paths.daemonFile,
                runtimeVersion: context.runtimeVersion,
                launchTarget: {
                    [BROWSER_REPO_ROOT_ENV]: context.repoRoot,
                    [HEADLESS]: env[HEADLESS] ?? "1",
                    [CHROMIUM_PROFILE]: paths.profileDir,
                    [EXECUTABLE_PATH]: executablePath ?? "",
                    [CDP_ENDPOINT]: env[CDP_ENDPOINT] ?? "",
                },
                manager,
                logPath: paths.logFile,
                onExit: (code) => process.exit(code),
            });
        } catch (error) {
            await manager.stop();
            throw error;
        }
        await new Promise(() => undefined);
        return;
    }
    if (parsed.command === "stop") {
        const staleRecovered = removeStaleBrowserState(paths.daemonFile);
        const state = readBrowserState(paths.daemonFile);
        if (!state) {
            console.log(JSON.stringify({
                ok: true,
                running: false,
                slug: context.slug,
                ...(staleRecovered ? {staleRecovered: true} : {}),
            }));
            return;
        }
        await stopBrowserDaemon(state, parsed.force);
        removeBrowserState(paths.daemonFile, state);
        console.log(JSON.stringify({ok: true, stopped: true}));
        return;
    }
    if (parsed.command === "restart") {
        removeStaleBrowserState(paths.daemonFile);
        const old = readBrowserState(paths.daemonFile);
        if (old && !env[CDP_ENDPOINT] && env[HEADLESS] === "0") {
            const display = shouldSpawnBrowserXvfb({headed: true, platform: process.platform, env: process.env})
                ? await spawnBrowserXvfb() : null;
            try {
                const browser = await chromium.launch({headless: false, executablePath: resolveBrowserExecutablePath({env}),
                    ...(display ? {env: {...process.env, DISPLAY: display.display}} : {})});
                await browser.close();
            } finally {
                await display?.close();
            }
        } else {
            requireBrowserCapability(context, parsed.launch);
        }
        if (old) {
            if (env[CDP_ENDPOINT]) {
                const connection = await chromium.connectOverCDP(env[CDP_ENDPOINT], {timeout: 5000});
                await connection.close();
            } else {
                const profileLock = paths.profileLockFile;
                if (browserProfileOwner(profileLock) !== old.pid) {
                    const lock = acquireBrowserProfileLock(profileLock);
                    if (!lock) {
                        throw new Error("Browser profile is locked by another live process");
                    }
                    lock.release();
                }
            }
            await stopBrowserDaemon(old, true);
        }
        const state = await ensureBrowserDaemon(common);
        console.log(JSON.stringify({
            ok: true,
            restarted: true,
            pid: state.pid,
            port: state.port,
        }));
        return;
    }
}

if (import.meta.main) {
    main(process.argv.slice(2)).catch((error) => {
        console.error((error as Error).message);
        process.exitCode = 1;
    });
}
