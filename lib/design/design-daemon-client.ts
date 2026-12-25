/**
 * @fileoverview 管理设计守护进程的客户端通信与生命周期
 */
import {spawn, type ChildProcess} from "node:child_process";
import {closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {isAbsolute, join} from "node:path";

import {PARAX_ENV} from "../config/settings.ts";
import {isProcessAlive} from "../platform/process.ts";
import {SUPERVISED_JOB_ID_ENV} from "../recovery/recovery.ts";
import {acquireDesignDaemonLock, DESIGN_DAEMON_MARKER, designDaemonPaths, readDesignDaemonState, removeDesignDaemonState, verifyDesignDaemonIdentity, type DesignDaemonState} from "./design-daemon-state.ts";

// 守护进程启动等待上限
const START_TIMEOUT_MS = 8_000;
// 守护进程状态轮询间隔
const POLL_MS = 50;

// 已确认可用的守护进程连接
export interface EnsuredDesignDaemon {
    port: number;
    pid: number;
    version: string;
    stateFile: string;
    spawned: boolean;
}

// 本次发布成功返回的看板信息
interface PublishedDesignBoard {
    id: string;
    url: string;
    sourceDir: string;
}

// 内存中托管的看板摘要
interface ListedDesignBoard {
    id: string;
    sourceDir: string;
    state: "serving" | "regenerating" | "done";
    title?: string;
    publishedAt: string;
}

// 守护进程健康状态
interface Health {
    ok: true;
    version: string;
    boards: number;
    activeBoards: number;
    uptime: number;
}

/**
 * 查询守护进程健康状态
 * @param port 本地监听端口
 */
async function health(port: number): Promise<Health | null> {
    let response: Response;
    try {
        response = await fetch(`http://127.0.0.1:${port}/health`, {signal: AbortSignal.timeout(1000)});
    } catch {
        return null;
    }
    if (!response.ok) {
        throw new Error(`design daemon health failed with HTTP ${response.status}`);
    }
    const body = await response.json() as Partial<Health> | null;
    if (!body || body.ok !== true || typeof body.version !== "string"
        || !Number.isInteger(body.activeBoards) || body.activeBoards! < 0
        || !Number.isInteger(body.boards) || body.boards! < body.activeBoards!
        || typeof body.uptime !== "number") {
        throw new Error("invalid design daemon health response");
    }
    return body as Health;
}

/**
 * 从发现文件生成客户端连接
 * @param state 已读取的进程状态
 * @param stateFile 发现文件路径
 * @param spawned 是否由本次调用启动
 */
function connection(state: DesignDaemonState, stateFile: string, spawned: boolean): EnsuredDesignDaemon {
    return {port: state.port, pid: state.pid, version: state.version, stateFile, spawned};
}

/**
 * 等待发现文件和健康检查同时可用
 * @param stateFile 发现文件路径
 * @param version 预期运行时版本
 */
async function waitForDaemon(stateFile: string, version: string): Promise<DesignDaemonState> {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
        const state = readDesignDaemonState(stateFile);
        const current = state ? await health(state.port) : null;
        if (state && current) {
            if (state.version !== version || current.version !== version) {
                throw new Error(`concurrent design daemon version does not match ${version}`);
            }
            return state;
        }
        await Bun.sleep(POLL_MS);
    }
    throw new Error(`timed out waiting for design daemon state ${stateFile}`);
}

/**
 * 等待指定进程退出
 * @param pid 进程编号
 */
async function waitForExit(pid: number): Promise<boolean> {
    const deadline = Date.now() + 2_000;
    while (isProcessAlive(pid) && Date.now() < deadline) {
        await Bun.sleep(POLL_MS);
    }
    return !isProcessAlive(pid);
}

/**
 * 仅终止命令标记已核对的守护进程
 * @param state 发现文件中的进程状态
 */
async function signalVerifiedDaemon(state: DesignDaemonState): Promise<void> {
    if (!isProcessAlive(state.pid) || state.pid === process.pid || !verifyDesignDaemonIdentity(state.pid, state.cmdlineMarker)) {
        return;
    }
    try {
        process.kill(state.pid, "SIGTERM");
    } catch {
        return;
    }
    if (!await waitForExit(state.pid) && verifyDesignDaemonIdentity(state.pid, state.cmdlineMarker)) {
        try {
            process.kill(state.pid, "SIGKILL");
        } catch {
            // 进程可能已经退出
        }
        await waitForExit(state.pid);
    }
}

/**
 * 请求守护进程正常关闭
 * @param state 发现文件中的进程状态
 */
async function requestShutdown(state: DesignDaemonState): Promise<Response | null> {
    try {
        return await fetch(`http://127.0.0.1:${state.port}/shutdown`, {method: "POST", signal: AbortSignal.timeout(2_000)});
    } catch {
        return null;
    }
}

/**
 * 复用或启动匹配当前版本的设计守护进程
 * @param options 项目目录、运行时版本和启动环境
 */
export async function ensureDesignDaemon(options: {
    stateRoot: string;
    slug: string;
    runtimeVersion: string;
    runtimeRoot: string;
    daemonEnv?: Record<string, string>;
}): Promise<EnsuredDesignDaemon> {
    const paths = designDaemonPaths(options.stateRoot, options.slug);
    const existing = readDesignDaemonState(paths.stateFile);
    const current = existing ? await health(existing.port) : null;
    if (existing && current?.version === options.runtimeVersion) {
        return connection(existing, paths.stateFile, false);
    }
    const lock = acquireDesignDaemonLock(paths.lockFile);
    if (lock === null) {
        return connection(await waitForDaemon(paths.stateFile, options.runtimeVersion), paths.stateFile, false);
    }
    const startupLog = join(paths.projectDir, "design-daemon-startup.log");
    try {
        // 锁内重新读取，避免覆盖另一个调用刚启动的进程
        const fresh = readDesignDaemonState(paths.stateFile);
        const active = fresh ? await health(fresh.port) : null;
        if (fresh && active?.version === options.runtimeVersion) {
            return connection(fresh, paths.stateFile, false);
        }
        if (fresh && active && active.activeBoards > 0) {
            throw new Error(`design daemon version ${active.version} owns ${active.activeBoards} active board(s); refusing to replace it with ${options.runtimeVersion}`);
        }
        if (fresh) {
            if (active) {
                const response = await requestShutdown(fresh);
                if (response && !response.ok) {
                    throw new Error(`design daemon refused shutdown: HTTP ${response.status}`);
                }
                await waitForExit(fresh.pid);
            }
            await signalVerifiedDaemon(fresh);
            removeDesignDaemonState(paths.stateFile);
        }
        mkdirSync(paths.projectDir, {recursive: true});
        writeFileSync(startupLog, "", {encoding: "utf8", mode: 0o600});
        const env: NodeJS.ProcessEnv = {
            ...process.env,
            [PARAX_ENV.STATE_ROOT]: options.stateRoot,
            PARAX_DESIGN_DAEMON_LOG: join(options.stateRoot, "design-daemon.log"),
            ...options.daemonEnv,
        };
        delete env[SUPERVISED_JOB_ID_ENV];
        let child: ChildProcess;
        const logFd = openSync(startupLog, "a");
        try {
            child = spawn(process.execPath, [
                join(options.runtimeRoot, "bin", "parax-design.ts"),
                "daemon-run", "--state-file", paths.stateFile,
                "--runtime-version", options.runtimeVersion,
                "--marker", DESIGN_DAEMON_MARKER,
            ], {
                detached: true,
                stdio: ["ignore", logFd, logFd],
                env,
            });
            child.unref();
        } finally {
            closeSync(logFd);
        }
        try {
            return connection(await waitForDaemon(paths.stateFile, options.runtimeVersion), paths.stateFile, true);
        } catch (error) {
            if (child.exitCode === null && child.signalCode === null) {
                child.kill();
            }
            throw new Error(`${(error as Error).message}\nStartup log:\n${readFileSync(startupLog, "utf8").slice(-2_000) || "(empty)"}`);
        }
    } finally {
        rmSync(startupLog, {force: true});
        lock.release();
    }
}

/**
 * 严格读取成功响应中的 JSON 对象
 * @param response HTTP 响应
 * @param label 操作名称
 */
async function checkedJson(response: Response, label: string): Promise<Record<string, unknown>> {
    const text = await response.text();
    if (!response.ok) {
        throw new Error(`${label} failed with HTTP ${response.status}: ${text}`);
    }
    const body = JSON.parse(text);
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
        throw new Error(`${label} returned an invalid response`);
    }
    return body;
}

/**
 * 发布新看板并核对本次成功响应
 * @param options 守护进程连接和 HTML 路径
 */
export async function publishDesignBoard(options: {
    daemon: EnsuredDesignDaemon;
    html: string;
}): Promise<PublishedDesignBoard> {
    const response = await fetch(`http://127.0.0.1:${options.daemon.port}/api/boards`, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({html: options.html}),
    });
    const body = await checkedJson(response, "publish design board");
    if (typeof body.id !== "string" || !body.id
        || body.url !== `http://127.0.0.1:${options.daemon.port}/boards/${body.id}/`
        || typeof body.sourceDir !== "string" || !isAbsolute(body.sourceDir)) {
        throw new Error("publish design board returned an invalid response");
    }
    return {id: body.id, url: body.url as string, sourceDir: body.sourceDir};
}

/**
 * 严格读取当前托管看板列表
 * @param daemon 守护进程连接
 */
export async function listDesignBoards(daemon: EnsuredDesignDaemon): Promise<ListedDesignBoard[]> {
    const body = await checkedJson(await fetch(`http://127.0.0.1:${daemon.port}/api/boards`), "list design boards");
    if (!Array.isArray(body.boards)) {
        throw new Error("list design boards returned an invalid response");
    }
    for (const board of body.boards) {
        if (!board || typeof board.id !== "string" || !board.id
            || typeof board.sourceDir !== "string" || !isAbsolute(board.sourceDir)
            || !["serving", "regenerating", "done"].includes(board.state)
            || (board.title !== undefined && typeof board.title !== "string")
            || typeof board.publishedAt !== "string") {
            throw new Error("list design boards returned an invalid board");
        }
    }
    return body.boards as ListedDesignBoard[];
}

/**
 * 在同一个看板上重新加载 HTML
 * @param options 守护进程端口、当前看板编号和 HTML 路径
 */
export async function reloadDesignBoard(options: {
    port: number;
    id: string;
    html: string;
}): Promise<{reloaded: true}> {
    const response = await fetch(`http://127.0.0.1:${options.port}/boards/${options.id}/api/reload`, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({html: options.html}),
    });
    const body = await checkedJson(response, "reload design board");
    if (body.reloaded !== true) {
        throw new Error("reload design board returned an invalid response");
    }
    return {reloaded: true};
}

/**
 * 停止已核对身份的守护进程
 * @param options 守护进程连接和显式强制关闭选项
 */
export async function stopDesignDaemon(options: {daemon: EnsuredDesignDaemon; force?: boolean}): Promise<void> {
    if (!isProcessAlive(options.daemon.pid)) {
        removeDesignDaemonState(options.daemon.stateFile);
        return;
    }
    const state = readDesignDaemonState(options.daemon.stateFile);
    if (!state || state.pid !== options.daemon.pid || state.pid === process.pid || !verifyDesignDaemonIdentity(state.pid, state.cmdlineMarker)) {
        throw new Error("design daemon process identity could not be verified");
    }
    const response = await requestShutdown(state);
    if (response && !response.ok && !options.force) {
        throw new Error(`stop design daemon failed with HTTP ${response.status}: ${await response.text()}`);
    }
    if (!response?.ok || !await waitForExit(state.pid)) {
        await signalVerifiedDaemon(state);
    }
    if (isProcessAlive(state.pid)) {
        throw new Error("timed out waiting for design daemon to stop");
    }
    removeDesignDaemonState(options.daemon.stateFile);
}
