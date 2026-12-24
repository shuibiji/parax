/**
 * @fileoverview 启动连接和停止项目浏览器守护进程
 */

import childProcess, {spawn, type ChildProcess} from "node:child_process";
import {
    closeSync,
    openSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {join} from "node:path";

import {PARAX_ENV} from "../config/settings.ts";
import {SUPERVISED_JOB_ID_ENV} from "../recovery/recovery.ts";
import type {BrowserRequest} from "./browser-commands.ts";
import {
    acquireBrowserProfileLock,
    BROWSER_DAEMON_MARKER,
    BROWSER_LAUNCH_ENV,
    BROWSER_REPO_ROOT_ENV,
    browserPathKey,
    browserPaths,
    browserProfileOwner,
    isProcessAlive,
    readBrowserState,
    removeBrowserState,
    removeStaleBrowserState,
    verifyBrowserProcessIdentity,
    worktreeBrowserKey,
    type BrowserDaemonState,
} from "./browser-state.ts";

// 显式配置与当前实例不匹配时的操作提示
const RESTART_REQUIRED = "Browser launch target differs; use 'restart' to change it";
// 守护进程状态轮询间隔
const POLL_MS = 50;
// 守护进程启动等待上限
const START_TIMEOUT_MS = 50_000;
// 守护进程停止等待上限
const STOP_TIMEOUT_MS = 15_000;

/**
 * 等待指定毫秒数
 * @param ms 等待时长
 * @returns 等待完成后的 Promise
 */
const sleep = (ms: number): Promise<void> => Bun.sleep(ms);

/**
 * 浏览器守护进程健康状态
 */
type BrowserHealth = {
    ok: true;
    runtimeVersion: string;
    launchTarget?: Record<string, string>;
    active: boolean;
    stopping: boolean;
};

/**
 * 校验守护进程健康响应
 * @param value 待检查值
 * @returns 是否为有效健康状态
 */
function isHealth(value: unknown): value is BrowserHealth {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return false;
    }
    const status = value as Record<string, unknown>;
    return status.ok === true
        && typeof status.runtimeVersion === "string"
        && typeof status.active === "boolean"
        && typeof status.stopping === "boolean";
}

/**
 * 读取守护进程健康状态
 * @param state 守护进程状态
 * @returns 健康状态或空值
 */
async function health(state: BrowserDaemonState): Promise<BrowserHealth | null> {
    try {
        const response = await fetch(`http://127.0.0.1:${state.port}/health`, {
            headers: {"x-parax-browser-control": state.controlToken},
            signal: AbortSignal.timeout(1000),
        });
        if (!response.ok) {
            return null;
        }
        const value = await response.json() as unknown;
        return isHealth(value) ? value : null;
    } catch {
        return null;
    }
}

/**
 * 等待守护进程状态可用
 * @param path 状态文件路径
 * @param options 启动配置
 * @param child 本次启动的子进程
 * @returns 可连接的守护进程状态
 */
async function waitForState(path: string, options: EnsureBrowserDaemonOptions, child?: ChildProcess): Promise<BrowserDaemonState> {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
        if (child && (child.exitCode !== null || child.signalCode !== null)) {
            throw new Error(`Browser daemon exited during startup: ${child.exitCode ?? child.signalCode}`);
        }
        const owner = child ? child.pid : browserProfileOwner(`${path}.startup.lock`);
        const state = await matchingDaemon(readBrowserState(path), options);
        if (state) {
            return state;
        }
        if (!owner || (!child && !isProcessAlive(owner))) {
            throw new Error("Browser daemon startup ended without publishing state");
        }
        await sleep(POLL_MS);
    }
    throw new Error("Timed out waiting for browser daemon");
}

interface BrowserDaemonLocation {
    stateRoot: string;
    slug: string;
    daemonEnv?: Record<string, string>;
}

/**
 * 从启动环境确定客户端和守护进程共用的目录
 * @param options 项目和启动环境
 */
export function browserDaemonPaths({stateRoot, slug, daemonEnv}: BrowserDaemonLocation) {
    const repo = daemonEnv?.[BROWSER_REPO_ROOT_ENV];
    return browserPaths(stateRoot, slug, daemonEnv?.[BROWSER_LAUNCH_ENV.CHROMIUM_PROFILE], repo && worktreeBrowserKey(repo));
}

/**
 * 查询项目浏览器守护进程状态
 * @param options 项目标识、状态目录和显式启动配置
 * @returns 可序列化的守护进程状态
 */
export async function browserDaemonStatus(options: BrowserDaemonLocation): Promise<Record<string, unknown>> {
    const paths = browserDaemonPaths(options);
    const staleRecovered = removeStaleBrowserState(paths.daemonFile);
    const state = readBrowserState(paths.daemonFile);
    if (!state) {
        return {
            ok: true,
            running: false,
            slug: options.slug,
            ...(staleRecovered ? {staleRecovered: true} : {}),
        };
    }
    const status = await health(state);
    if (!verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
        removeBrowserState(paths.daemonFile, state);
        return {ok: true, running: false, slug: options.slug, staleRecovered: true};
    }
    if (!status) {
        throw new Error("Browser daemon is running but its health check failed");
    }
    return {
        ok: true,
        running: true,
        slug: options.slug,
        pid: state.pid,
        port: state.port,
        runtimeVersion: status.runtimeVersion,
        active: status.active,
        stopping: status.stopping,
        ...(!matchesLaunchTarget(status, options.daemonEnv) ? {reason: RESTART_REQUIRED} : {}),
    };
}

/**
 * 浏览器守护进程启动选项
 */
interface EnsureBrowserDaemonOptions extends BrowserDaemonLocation {
    runtimeVersion: string;
    runtimeRoot: string;
    existingOnly?: boolean;
    beforeStart?: () => void;
}

/**
 * 比较调用方显式选择的浏览器配置
 * @param status 已有实例的健康响应
 * @param env 启动环境
 */
function matchesLaunchTarget(status: BrowserHealth, env: Record<string, string> = {}): boolean {
    const {CDP_ENDPOINT, EXECUTABLE_PATH, HEADLESS, CHROMIUM_PROFILE} = BROWSER_LAUNCH_ENV;
    const target = status.launchTarget;
    const keys = env[CDP_ENDPOINT] ? [CDP_ENDPOINT] : [EXECUTABLE_PATH, HEADLESS, CHROMIUM_PROFILE];
    if (!env[CDP_ENDPOINT] && target?.[CDP_ENDPOINT] && keys.some(key => env[key])) {
        return false;
    }
    return [BROWSER_REPO_ROOT_ENV, ...keys].every(key => {
        const expected = env[key];
        const actual = target?.[key];
        if (!expected || actual === expected) {
            return true;
        }
        return key !== CDP_ENDPOINT && key !== HEADLESS && !!actual && browserPathKey(actual) === browserPathKey(expected);
    });
}

/**
 * 核对现有守护进程是否可复用
 * @param state 现有守护进程状态
 * @param options 所需版本及启动目标
 * @returns 可复用状态或空值
 */
async function matchingDaemon(
    state: BrowserDaemonState | null,
    options: EnsureBrowserDaemonOptions,
): Promise<BrowserDaemonState | null> {
    if (!state || !verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
        return null;
    }
    const status = await health(state);
    if (!status) {
        if (!verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
            return null;
        }
        throw new Error("Browser daemon is running but its health check failed");
    }
    if (status.runtimeVersion !== options.runtimeVersion) {
        throw new Error(`Browser daemon version ${status.runtimeVersion} does not match ${options.runtimeVersion}`);
    }
    if (status.stopping) {
        throw new Error("Browser daemon is stopping");
    }
    if (!matchesLaunchTarget(status, options.daemonEnv)) {
        throw new Error(RESTART_REQUIRED);
    }
    return state;
}

/**
 * 终止尚未完成启动的子进程组
 * @param child 子进程
 */
function terminateChild(child: ChildProcess): void {
    const pid = child.pid;
    if (!pid) {
        return;
    }
    try {
        if (process.platform === "win32") {
            childProcess.execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"]);
        } else {
            process.kill(-pid, "SIGTERM");
        }
    } catch {
        try {
            child.kill("SIGTERM");
        } catch {
            // 子进程已退出时无需继续处理
        }
    }
}

/**
 * 确保项目浏览器守护进程正在运行
 * @param options 守护进程启动选项
 * @returns 可连接的守护进程状态
 */
export async function ensureBrowserDaemon(
    options: EnsureBrowserDaemonOptions,
): Promise<BrowserDaemonState> {
    const paths = browserDaemonPaths(options);
    removeStaleBrowserState(paths.daemonFile);
    const existing = readBrowserState(paths.daemonFile);
    const matched = await matchingDaemon(existing, options);
    if (matched) {
        return matched;
    }
    if (options.existingOnly) {
        throw new Error("No active browser daemon for this project");
    }
    if (existing) {
        removeBrowserState(paths.daemonFile, existing);
    }

    const startupLock = `${paths.daemonFile}.startup.lock`;
    const lock = acquireBrowserProfileLock(startupLock);
    if (!lock) {
        return waitForState(paths.daemonFile, options);
    }

    try {
        const fresh = readBrowserState(paths.daemonFile);
        const freshMatch = await matchingDaemon(fresh, options);
        if (freshMatch) {
            return freshMatch;
        }
        if (fresh) {
            removeBrowserState(paths.daemonFile, fresh);
        }

        options.beforeStart?.();
        const startupLog = join(paths.browserDir, "startup.log");
        writeFileSync(startupLog, "", {mode: 0o600});
        const descriptor = openSync(startupLog, "a");
        let child: ChildProcess;
        try {
            const env: NodeJS.ProcessEnv = {
                ...process.env,
                ...options.daemonEnv,
                [PARAX_ENV.STATE_ROOT]: options.stateRoot,
                [PARAX_ENV.PROJECT_SLUG]: options.slug,
            };
            delete env[SUPERVISED_JOB_ID_ENV];
            if (!env[BROWSER_LAUNCH_ENV.CDP_ENDPOINT]) {
                delete env[BROWSER_LAUNCH_ENV.CDP_ENDPOINT];
            }
            child = spawn(process.execPath, [
                join(options.runtimeRoot, "bin", "parax-browser.ts"),
                "daemon-run",
                "--marker",
                BROWSER_DAEMON_MARKER,
            ], {
                cwd: options.runtimeRoot,
                detached: true,
                stdio: ["ignore", descriptor, descriptor],
                env,
            });
            child.unref();
        } finally {
            closeSync(descriptor);
        }

        try {
            return await waitForState(paths.daemonFile, options, child);
        } catch (error) {
            if (child.exitCode === null && child.signalCode === null) {
                terminateChild(child);
            }
            let details = "";
            try {
                details = readFileSync(startupLog, "utf8").slice(-2000);
            } catch {
                // 启动日志不可读时保留原始启动错误
            }
            throw new Error(`${(error as Error).message}${details ? `\n${details}` : ""}`);
        }
    } finally {
        rmSync(join(paths.browserDir, "startup.log"), {force: true});
        lock.release();
    }
}

/**
 * 调用守护进程控制接口
 * @param state 守护进程状态
 * @param path 接口路径
 * @param requestBody 请求正文
 * @returns JSON 响应对象
 */
async function call(
    state: BrowserDaemonState,
    path: string,
    requestBody: unknown,
): Promise<Record<string, unknown>> {
    const response = await fetch(`http://127.0.0.1:${state.port}${path}`, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            "x-parax-browser-control": state.controlToken,
        },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(path === "/stop" ? STOP_TIMEOUT_MS : 310_000),
    });
    let parsed: unknown;
    try {
        parsed = await response.json();
    } catch {
        parsed = null;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error(`Browser daemon returned invalid JSON with HTTP ${response.status}`);
    }
    const value = parsed as Record<string, unknown>;
    if (!response.ok) {
        throw new Error(typeof value.error === "string" ? value.error : `Browser daemon HTTP ${response.status}`);
    }
    return value;
}

/**
 * 向浏览器守护进程发送命令
 * @param state 守护进程状态
 * @param request 浏览器命令
 * @returns 浏览器命令结果
 */
export async function sendBrowserCommand(
    state: BrowserDaemonState,
    request: BrowserRequest,
): Promise<unknown> {
    return (await call(state, "/command", request)).result;
}

/**
 * 向浏览器守护进程组发送信号
 * @param state 守护进程状态
 * @param signal 进程信号
 */
function signalBrowserDaemon(state: BrowserDaemonState, signal: NodeJS.Signals): void {
    if (state.pid === process.pid || !verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
        return;
    }
    try {
        if (process.platform === "win32") {
            childProcess.execFileSync("taskkill", ["/PID", String(state.pid), "/T", "/F"]);
        } else {
            process.kill(-state.pid, signal);
        }
    } catch {
        try {
            process.kill(state.pid, signal);
        } catch {
            // 进程已退出时无需继续处理
        }
    }
}

/**
 * 停止浏览器守护进程
 * @param state 守护进程状态
 * @param force 是否允许强制终止
 */
export async function stopBrowserDaemon(state: BrowserDaemonState, force = false): Promise<void> {
    if (!isProcessAlive(state.pid)) {
        return;
    }
    if (
        state.pid === process.pid
        || !verifyBrowserProcessIdentity(state.pid, state.commandMarker)
    ) {
        throw new Error("Browser daemon process identity could not be verified");
    }
    try {
        await call(state, "/stop", {force});
    } catch (error) {
        if (!force) {
            throw error;
        }
        signalBrowserDaemon(state, "SIGTERM");
    }
    const deadline = Date.now() + STOP_TIMEOUT_MS;
    let unhealthySince: number | null = null;
    let signaled = false;
    while (Date.now() < deadline) {
        const running = await health(state);
        if (!isProcessAlive(state.pid)) {
            return;
        }
        if (!running) {
            unhealthySince ??= Date.now();
            if (force && !signaled && Date.now() - unhealthySince >= 500) {
                signalBrowserDaemon(state, "SIGTERM");
                signaled = true;
            }
        } else {
            unhealthySince = null;
        }
        await sleep(POLL_MS);
    }
    if (force) {
        signalBrowserDaemon(state, "SIGKILL");
        const killDeadline = Date.now() + 2_000;
        while (Date.now() < killDeadline) {
            if (!isProcessAlive(state.pid)) {
                return;
            }
            await sleep(POLL_MS);
        }
    }
    throw new Error("Timed out waiting for browser daemon to stop");
}
