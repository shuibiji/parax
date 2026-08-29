/**
 * @fileoverview 启动连接和停止项目浏览器守护进程
 */

import {spawn, type ChildProcess} from "node:child_process";
import {
    closeSync,
    mkdirSync,
    openSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {join} from "node:path";

import type {BrowserRequest} from "./browser-commands.ts";
import {
    acquireBrowserProfileLock,
    browserPaths,
    isProcessAlive,
    readBrowserState,
    removeBrowserState,
    removeStaleBrowserState,
    verifyBrowserProcessIdentity,
    type BrowserDaemonState,
} from "./browser-state.ts";

// 守护进程状态轮询间隔
const POLL_MS = 50;
// 守护进程启动等待上限
const START_TIMEOUT_MS = 10_000;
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
    const health = value as Record<string, unknown>;
    return health.ok === true
        && typeof health.runtimeVersion === "string"
        && typeof health.active === "boolean"
        && typeof health.stopping === "boolean";
}

/**
 * 读取守护进程健康状态
 * @param state 守护进程状态
 * @returns 健康状态或空值
 */
async function health(state: BrowserDaemonState): Promise<BrowserHealth | null> {
    try {
        const response = await fetch(`http://127.0.0.1:${state.port}/health`, {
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
 * @returns 可连接的守护进程状态
 */
async function waitForState(path: string): Promise<BrowserDaemonState> {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
        const state = readBrowserState(path);
        if (
            state
            && verifyBrowserProcessIdentity(state.pid, state.commandMarker)
            && await health(state)
        ) {
            return state;
        }
        await sleep(POLL_MS);
    }
    throw new Error("Timed out waiting for browser daemon");
}

/**
 * 查询项目浏览器守护进程状态
 * @param options 项目标识状态目录和运行时版本
 * @returns 可序列化的守护进程状态
 */
export async function browserDaemonStatus(options: {
    stateRoot: string;
    slug: string;
    runtimeVersion: string;
}): Promise<Record<string, unknown>> {
    const paths = browserPaths(options.stateRoot, options.slug);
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
    if (!status || !verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
        removeBrowserState(paths.daemonFile, state);
        return {ok: true, running: false, slug: options.slug, staleRecovered: true};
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
    };
}

/**
 * 浏览器守护进程启动选项
 */
export interface EnsureBrowserDaemonOptions {
    stateRoot: string;
    slug: string;
    runtimeVersion: string;
    runtimeRoot: string;
    daemonEnv?: Record<string, string>;
}

/**
 * 核对现有守护进程是否可复用
 * @param state 现有守护进程状态
 * @param runtimeVersion 所需运行时版本
 * @returns 可复用状态或空值
 */
async function matchingDaemon(
    state: BrowserDaemonState | null,
    runtimeVersion: string,
): Promise<BrowserDaemonState | null> {
    if (!state || !verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
        return null;
    }
    const status = await health(state);
    if (!status) {
        return null;
    }
    if (status.runtimeVersion !== runtimeVersion) {
        throw new Error(`Browser daemon version ${status.runtimeVersion} does not match ${runtimeVersion}`);
    }
    if (status.stopping) {
        return null;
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
            child.kill("SIGKILL");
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
    const paths = browserPaths(options.stateRoot, options.slug);
    removeStaleBrowserState(paths.daemonFile);
    const existing = readBrowserState(paths.daemonFile);
    const matched = await matchingDaemon(existing, options.runtimeVersion);
    if (matched) {
        return matched;
    }
    if (existing) {
        removeBrowserState(paths.daemonFile, existing);
    }

    const startupLock = `${paths.daemonFile}.startup.lock`;
    const lock = acquireBrowserProfileLock(startupLock);
    if (!lock) {
        return waitForState(paths.daemonFile);
    }

    let child: ChildProcess | null = null;
    try {
        const fresh = readBrowserState(paths.daemonFile);
        const freshMatch = await matchingDaemon(fresh, options.runtimeVersion);
        if (freshMatch) {
            return freshMatch;
        }
        if (fresh) {
            removeBrowserState(paths.daemonFile, fresh);
        }

        mkdirSync(paths.browserDir, {recursive: true, mode: 0o700});
        const startupLog = join(paths.browserDir, "startup.log");
        writeFileSync(startupLog, "", {mode: 0o600});
        const descriptor = openSync(startupLog, "a");
        try {
            child = spawn(process.execPath, [
                join(options.runtimeRoot, "bin", "parax-browser.ts"),
                "daemon-run",
                "--marker",
                "parax-browser-daemon",
            ], {
                cwd: options.runtimeRoot,
                detached: true,
                stdio: ["ignore", descriptor, descriptor],
                env: {
                    ...process.env,
                    PARAX_STATE_ROOT: options.stateRoot,
                    PARAX_PROJECT_SLUG: options.slug,
                    ...(options.daemonEnv ?? {}),
                },
            });
            child.unref();
        } finally {
            closeSync(descriptor);
        }

        try {
            const state = await waitForState(paths.daemonFile);
            rmSync(startupLog, {force: true});
            return state;
        } catch (error) {
            if (child) {
                terminateChild(child);
            }
            let details = "";
            try {
                details = readFileSync(startupLog, "utf8").slice(-2000);
            } catch {
                // 启动日志不可读时保留原始启动错误
            }
            rmSync(startupLog, {force: true});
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
        signal: AbortSignal.timeout(310_000),
    });
    let value: Record<string, unknown>;
    try {
        const parsed = await response.json() as unknown;
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            throw new Error();
        }
        value = parsed as Record<string, unknown>;
    } catch {
        throw new Error(`Browser daemon returned invalid JSON with HTTP ${response.status}`);
    }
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
            process.kill(state.pid, signal);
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
        const processStopped = state.pid === process.pid || !isProcessAlive(state.pid);
        if (!running && processStopped) {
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
