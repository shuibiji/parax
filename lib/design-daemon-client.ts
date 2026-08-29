/**
 * @fileoverview 管理设计守护进程的客户端通信与生命周期
 */

import {spawn} from "node:child_process";
import {
    closeSync,
    mkdirSync,
    openSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import {dirname, join} from "node:path";

import type {DesignFeedback} from "./design-artifact.ts";
import {
    acquireDesignDaemonLock,
    DESIGN_DAEMON_MARKER,
    designDaemonPaths,
    isProcessAlive,
    readDesignDaemonState,
    removeDesignDaemonState,
    verifyDesignDaemonIdentity,
    type DesignDaemonState,
} from "./design-daemon-state.ts";

// 守护进程启动等待上限
const START_TIMEOUT_MS = 8_000;
// 守护进程状态轮询间隔
const POLL_MS = 50;

// 已确认可用的设计守护进程连接信息
export interface EnsuredDesignDaemon {
    port: number;
    pid: number;
    runtimeVersion: string;
    controlToken: string;
    stateFile: string;
    spawned: boolean;
}

// 已发布设计看板的访问与来源信息
export interface PublishedDesignBoard {
    id: string;
    url: string;
    token: string;
    revision: number;
    sourceDir: string;
    runId: string;
}

// 守护进程返回的设计看板摘要
export interface ListedDesignBoard {
    id: string;
    runId: string;
    revision: number;
    state: "serving" | "regenerating" | "done";
    title?: string;
    publishedAt: string;
}

// 守护进程健康检查结果
interface Health {
    ok: true;
    runtimeVersion: string;
    boards: number;
    activeBoards: number;
    uptime: number;
}

/**
 * 暂停指定时长
 *
 * @param milliseconds 暂停的毫秒数
 * @returns 暂停完成时兑现的 Promise
 */
function sleep(milliseconds: number): Promise<void> {
    return Bun.sleep(milliseconds);
}

/**
 * 查询守护进程健康状态
 *
 * @param port 守护进程监听端口
 * @param timeout 请求超时毫秒数
 * @returns 有效的健康状态，无法确认时返回 null
 */
async function health(port: number, timeout = 1000): Promise<Health | null> {
    try {
        const response = await fetch(`http://127.0.0.1:${port}/health`, {
            signal: AbortSignal.timeout(timeout),
        });
        if (!response.ok) {
            return null;
        }
        const body = await response.json() as Partial<Health>;
        if (
            body.ok !== true
            || typeof body.runtimeVersion !== "string"
            || typeof body.activeBoards !== "number"
        ) {
            return null;
        }
        return body as Health;
    } catch {
        return null;
    }
}

/**
 * 将持久化状态转换为客户端连接信息
 *
 * @param state 守护进程持久化状态
 * @param spawned 是否由当前调用启动
 * @returns 客户端可用的连接信息
 */
function daemonFromState(state: DesignDaemonState, spawned: boolean): EnsuredDesignDaemon {
    return {
        port: state.port,
        pid: state.pid,
        runtimeVersion: state.runtimeVersion,
        controlToken: state.controlToken,
        stateFile: "",
        spawned,
    };
}

/**
 * 等待守护进程写入可用状态
 *
 * @param stateFile 状态文件路径
 * @param timeoutMs 等待上限毫秒数
 * @returns 已通过健康检查的守护进程状态
 */
async function waitForDaemon(
    stateFile: string,
    timeoutMs = START_TIMEOUT_MS,
): Promise<DesignDaemonState> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const state = readDesignDaemonState(stateFile);
        if (state && await health(state.port)) {
            return state;
        }
        await sleep(POLL_MS);
    }
    throw new Error(`timed out waiting for design daemon state ${stateFile}`);
}

/**
 * 等待指定进程退出
 *
 * @param pid 进程标识符
 * @param timeoutMs 等待上限毫秒数
 * @returns 进程是否已在期限内退出
 */
async function waitForExit(pid: number, timeoutMs = 2_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (!isProcessAlive(pid)) {
            return true;
        }
        await sleep(POLL_MS);
    }
    return !isProcessAlive(pid);
}

/**
 * 仅向身份已验证的守护进程发送终止信号
 *
 * @param state 守护进程持久化状态
 */
async function signalVerifiedDaemon(state: DesignDaemonState): Promise<void> {
    if (!isProcessAlive(state.pid)) {
        return;
    }
    if (!verifyDesignDaemonIdentity(state.pid, state.commandMarker)) {
        return;
    }
    try {
        process.kill(state.pid, "SIGTERM");
    } catch {
        return;
    }
    if (await waitForExit(state.pid)) {
        return;
    }
    if (verifyDesignDaemonIdentity(state.pid, state.commandMarker)) {
        try {
            process.kill(state.pid, "SIGKILL");
        } catch {
            // 忽略进程在信号发送前已退出的情况
        }
        await waitForExit(state.pid);
    }
}

/**
 * 请求守护进程自行关闭
 *
 * @param state 守护进程持久化状态
 * @param force 是否允许强制关闭仍有活动看板的进程
 * @returns 关闭请求响应，请求失败时返回 null
 */
async function requestShutdown(state: DesignDaemonState, force: boolean): Promise<Response | null> {
    try {
        return await fetch(`http://127.0.0.1:${state.port}/shutdown`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "x-parax-design-control": state.controlToken,
            },
            body: JSON.stringify({force}),
            signal: AbortSignal.timeout(2_000),
        });
    } catch {
        return null;
    }
}

/**
 * 复用或启动与指定运行时版本匹配的设计守护进程
 *
 * @param options 启动状态目录、项目标识、运行时版本与环境配置
 * @returns 可用的守护进程连接信息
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
    if (existing) {
        const currentHealth = await health(existing.port);
        if (currentHealth && currentHealth.runtimeVersion === options.runtimeVersion) {
            return {...daemonFromState(existing, false), stateFile: paths.stateFile};
        }
        if (currentHealth && currentHealth.activeBoards > 0) {
            throw new Error(
                `design daemon version ${currentHealth.runtimeVersion} owns ${currentHealth.activeBoards} active board(s); refusing to replace it with ${options.runtimeVersion}`,
            );
        }
        if (currentHealth) {
            await requestShutdown(existing, false);
            await waitForExit(existing.pid);
        } else {
            await signalVerifiedDaemon(existing);
        }
        removeDesignDaemonState(paths.stateFile);
    }

    const lock = acquireDesignDaemonLock(paths.lockFile);
    if (lock === null) {
        const state = await waitForDaemon(paths.stateFile);
        if (state.runtimeVersion !== options.runtimeVersion) {
            throw new Error(`concurrent design daemon started version ${state.runtimeVersion}, expected ${options.runtimeVersion}`);
        }
        return {...daemonFromState(state, false), stateFile: paths.stateFile};
    }

    try {
        const fresh = readDesignDaemonState(paths.stateFile);
        if (fresh && await health(fresh.port)) {
            if (fresh.runtimeVersion !== options.runtimeVersion) {
                throw new Error(`design daemon version ${fresh.runtimeVersion} does not match ${options.runtimeVersion}`);
            }
            return {...daemonFromState(fresh, false), stateFile: paths.stateFile};
        }

        mkdirSync(paths.projectDir, {recursive: true});
        const startupLog = join(options.stateRoot, "design-daemon-startup.log");
        mkdirSync(dirname(startupLog), {recursive: true});
        writeFileSync(startupLog, "", {encoding: "utf8", mode: 0o600});
        const logFd = openSync(startupLog, "a");
        const child = spawn(
            "bun",
            [
                join(options.runtimeRoot, "bin", "parax-design.ts"),
                "daemon-run",
                "--state-file",
                paths.stateFile,
                "--runtime-version",
                options.runtimeVersion,
                "--marker",
                DESIGN_DAEMON_MARKER,
            ],
            {
                detached: true,
                stdio: ["ignore", logFd, logFd],
                env: {
                    ...process.env,
                    PARAX_STATE_ROOT: options.stateRoot,
                    PARAX_DESIGN_DAEMON_LOG: join(options.stateRoot, "design-daemon.log"),
                    ...(options.daemonEnv ?? {}),
                },
            },
        );
        child.unref();
        closeSync(logFd);
        try {
            const state = await waitForDaemon(paths.stateFile);
            return {...daemonFromState(state, true), stateFile: paths.stateFile};
        } catch (error) {
            let details = "";
            try {
                details = readFileSync(startupLog, "utf8").slice(-2_000);
            } catch {
                // 启动日志不可读时保留空详情
            }
            throw new Error(`${(error as Error).message}\nStartup log:\n${details || "(empty)"}`);
        }
    } finally {
        lock.release();
    }
}

/**
 * 生成指定看板的守护进程接口地址
 *
 * @param daemon 守护进程连接信息
 * @param board 已发布的设计看板
 * @param path 看板内的接口路径
 * @returns 完整的本地接口地址
 */
function boardEndpoint(
    daemon: EnsuredDesignDaemon,
    board: PublishedDesignBoard,
    path: string,
): string {
    return `http://127.0.0.1:${daemon.port}/boards/${board.id}/${path}`;
}

/**
 * 解析 JSON 响应并将失败状态转换为带上下文的错误
 *
 * @param response HTTP 响应
 * @param label 操作名称
 * @returns 解析后的 JSON 对象
 */
async function checkedJson(
    response: Response,
    label: string,
): Promise<Record<string, unknown>> {
    const text = await response.text();
    let body: Record<string, unknown> = {};
    try {
        body = JSON.parse(text) as Record<string, unknown>;
    } catch {
        // 非 JSON 响应由后续状态检查统一处理
    }
    if (!response.ok) {
        throw new Error(`${label} failed with HTTP ${response.status}: ${String(body.error ?? text)}`);
    }
    return body;
}

/**
 * 解析守护进程返回的看板摘要列表
 * @param value 待解析的响应对象
 * @returns 已校验的看板摘要
 */
function parseListedDesignBoards(value: Record<string, unknown>): ListedDesignBoard[] {
    if (Object.keys(value).length !== 1 || !Array.isArray(value.boards)) {
        throw new Error("list design boards returned an invalid response");
    }
    const boards: ListedDesignBoard[] = [];
    const ids = new Set<string>();
    for (const raw of value.boards) {
        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
            throw new Error("list design boards returned an invalid board");
        }
        const board = raw as Record<string, unknown>;
        const allowed = new Set([
            "id",
            "runId",
            "revision",
            "state",
            "title",
            "publishedAt",
        ]);
        if (
            Object.keys(board).some((field) => !allowed.has(field))
            || typeof board.id !== "string"
            || !/^b-[A-Za-z0-9-]+$/.test(board.id)
            || ids.has(board.id)
            || typeof board.runId !== "string"
            || board.runId.length === 0
            || !Number.isSafeInteger(board.revision)
            || (board.revision as number) < 1
            || (
                board.state !== "serving"
                && board.state !== "regenerating"
                && board.state !== "done"
            )
            || (board.title !== undefined && typeof board.title !== "string")
            || typeof board.publishedAt !== "string"
            || Number.isNaN(Date.parse(board.publishedAt))
        ) {
            throw new Error("list design boards returned an invalid board");
        }
        ids.add(board.id);
        boards.push({
            id: board.id,
            runId: board.runId,
            revision: board.revision as number,
            state: board.state,
            ...(board.title === undefined ? {} : {title: board.title}),
            publishedAt: board.publishedAt,
        });
    }
    return boards;
}

/**
 * 将设计 HTML 发布为本地看板
 *
 * @param options 守护进程、设计产物与看板元数据
 * @returns 已发布看板的访问与来源信息
 */
export async function publishDesignBoard(options: {
    daemon: EnsuredDesignDaemon;
    html: string;
    htmlSha256: string;
    runId: string;
    revision: number;
    labels: string[];
    title?: string;
    capabilityToken?: string;
}): Promise<PublishedDesignBoard> {
    const response = await fetch(`http://127.0.0.1:${options.daemon.port}/api/boards`, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({
            html: options.html,
            htmlSha256: options.htmlSha256,
            runId: options.runId,
            revision: options.revision,
            labels: options.labels,
            title: options.title,
            capabilityToken: options.capabilityToken,
        }),
    });
    const body = await checkedJson(response, "publish design board");
    const fields = Object.keys(body).sort();
    if (
        fields.length !== 5
        || fields.join(",") !== "id,revision,sourceDir,token,url"
        || typeof body.id !== "string"
        || !/^b-[A-Za-z0-9-]+$/.test(body.id)
        || typeof body.url !== "string"
        || typeof body.token !== "string"
        || !/^[A-Za-z0-9_-]{16,128}$/.test(body.token)
        || body.revision !== options.revision
        || typeof body.sourceDir !== "string"
        || body.sourceDir.length === 0
        || (
            options.capabilityToken !== undefined
            && body.token !== options.capabilityToken
        )
    ) {
        throw new Error("publish design board returned an invalid response");
    }
    const url = new URL(body.url);
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
        throw new Error("publish design board returned an invalid URL");
    }
    return {
        id: body.id,
        url: body.url,
        token: body.token,
        revision: body.revision,
        sourceDir: body.sourceDir,
        runId: options.runId,
    };
}

/**
 * 列出守护进程当前托管的设计看板
 * @param daemon 守护进程连接信息
 * @returns 已严格校验的看板摘要
 */
export async function listDesignBoards(
    daemon: EnsuredDesignDaemon,
): Promise<ListedDesignBoard[]> {
    const response = await fetch(`http://127.0.0.1:${daemon.port}/api/boards`);
    const body = await checkedJson(response, "list design boards");
    return parseListedDesignBoards(body);
}

/**
 * 向设计看板提交结构化反馈
 *
 * @param options 守护进程、看板与反馈内容
 * @returns 守护进程确认的反馈动作与版本
 */
export async function postDesignFeedback(options: {
    daemon: EnsuredDesignDaemon;
    board: PublishedDesignBoard;
    feedback: DesignFeedback;
}): Promise<{received: true; action: string; revision: number}> {
    const response = await fetch(
        boardEndpoint(options.daemon, options.board, "api/feedback"),
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "x-parax-design-token": options.board.token,
            },
            body: JSON.stringify(options.feedback),
        },
    );
    return await checkedJson(response, "design feedback") as unknown as {
        received: true;
        action: string;
        revision: number;
    };
}

/**
 * 用新 HTML 重新加载已有设计看板
 *
 * @param options 守护进程、看板、新设计产物与当前版本
 * @returns 重新加载后的看板版本
 */
export async function reloadDesignBoard(options: {
    daemon: EnsuredDesignDaemon;
    board: PublishedDesignBoard;
    html: string;
    htmlSha256: string;
    revision: number;
}): Promise<{reloaded: true; revision: number}> {
    const response = await fetch(
        boardEndpoint(options.daemon, options.board, "api/reload"),
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "x-parax-design-token": options.board.token,
            },
            body: JSON.stringify({
                html: options.html,
                htmlSha256: options.htmlSha256,
                revision: options.revision,
            }),
        },
    );
    const body = await checkedJson(response, "reload design board");
    if (
        Object.keys(body).sort().join(",") !== "reloaded,revision"
        || body.reloaded !== true
        || body.revision !== options.revision + 1
    ) {
        throw new Error("reload design board returned an invalid response");
    }
    return {reloaded: true, revision: body.revision};
}

/**
 * 读取设计守护进程健康状态
 *
 * @param daemon 守护进程连接信息
 * @returns 当前健康状态
 */
export async function designDaemonStatus(daemon: EnsuredDesignDaemon): Promise<Health> {
    const result = await health(daemon.port);
    if (result === null) {
        throw new Error("design daemon is not responding");
    }
    return result;
}

/**
 * 安全停止已验证身份的设计守护进程
 *
 * @param options 守护进程连接信息与强制关闭选项
 */
export async function stopDesignDaemon(options: {
    daemon: EnsuredDesignDaemon;
    force?: boolean;
}): Promise<void> {
    const state = readDesignDaemonState(options.daemon.stateFile) ?? {
        version: 1 as const,
        pid: options.daemon.pid,
        port: options.daemon.port,
        startedAt: "unknown",
        runtimeVersion: options.daemon.runtimeVersion,
        commandMarker: DESIGN_DAEMON_MARKER,
        controlToken: options.daemon.controlToken,
    };
    if (!isProcessAlive(state.pid)) {
        removeDesignDaemonState(options.daemon.stateFile);
        return;
    }
    if (
        state.pid === process.pid
        || !verifyDesignDaemonIdentity(state.pid, state.commandMarker)
    ) {
        throw new Error("design daemon process identity could not be verified");
    }
    const response = await requestShutdown(state, options.force === true);
    if (response && !response.ok) {
        const text = await response.text();
        throw new Error(`stop design daemon failed with HTTP ${response.status}: ${text}`);
    }
    if (!await waitForExit(state.pid)) {
        await signalVerifiedDaemon(state);
    }
    if (isProcessAlive(state.pid)) {
        throw new Error("timed out waiting for design daemon to stop");
    }
    removeDesignDaemonState(options.daemon.stateFile);
}
