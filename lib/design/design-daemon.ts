/**
 * @fileoverview 提供本地设计看板守护进程及其 HTTP 运行时
 */
import {randomBytes} from "node:crypto";
import {appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync} from "node:fs";
import {dirname, sep} from "node:path";

import {parseDesignFeedback, writeDesignFeedback} from "./design-artifact.ts";
import {DESIGN_DAEMON_MARKER, removeDesignDaemonState, writeDesignDaemonState} from "./design-daemon-state.ts";

// 设计看板在守护进程中的状态
export type DesignBoardState = "serving" | "regenerating" | "done";

// 守护进程内存中的看板
interface HostedBoard {
    id: string;
    sourceDir: string;
    htmlContent: string;
    state: DesignBoardState;
    title?: string;
    publishedAt: number;
    lastTouched: number;
}

// 设计守护进程 HTTP 运行时配置
export interface DesignDaemonRuntimeOptions {
    runtimeVersion: string;
    maxBoards?: number;
    idleMs?: number;
    /**
     * 读取当前时间
     */
    now?: () => number;
    /**
     * 处理守护进程关闭请求
     */
    onShutdown?: () => void;
    /**
     * 记录守护进程消息
     * @param message 消息正文
     */
    log?: (message: string) => void;
}

// 设计守护进程 HTTP 运行时
export interface DesignDaemonRuntime {
    /**
     * 处理本地请求
     * @param request HTTP 请求
     */
    fetch(request: Request): Promise<Response>;
    /**
     * 检查是否达到空闲关闭时间
     */
    idleCheck(): boolean;
    /**
     * 统计全部看板与活动看板
     */
    counts(): {boards: number; activeBoards: number};
}

// 设计看板路由及可选子路径
const BOARD_PATH = /^\/boards\/([a-zA-Z0-9_-]+)(\/.*)?$/;

/**
 * 返回 JSON 错误响应
 * @param status HTTP 状态码
 * @param error 错误消息
 */
function jsonError(status: number, error: string): Response {
    return Response.json({error}, {status});
}

/**
 * 验证请求来自本机且来源头与目标一致
 * @param request 待验证请求
 */
function isLoopbackRequest(request: Request): boolean {
    const url = new URL(request.url);
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
        return false;
    }
    const origin = request.headers.get("Origin");
    return origin === null || origin === url.origin;
}

/**
 * 读取 JSON 请求对象
 * @param request 待读取请求
 */
async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
    const text = await request.text();
    const value = JSON.parse(text || "{}");
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("Expected a JSON object");
    }
    return value;
}

/**
 * 读取 HTML 及其真实父目录
 * @param path HTML 文件路径
 */
function readBoardHtml(path: unknown): {sourceDir: string; htmlContent: string} {
    if (typeof path !== "string" || !path) {
        throw new Error("HTML path is required");
    }
    const file = realpathSync(path);
    if (!statSync(file).isFile()) {
        throw new Error(`HTML path must be a file: ${path}`);
    }
    return {sourceDir: dirname(file), htmlContent: readFileSync(file, "utf8")};
}

/**
 * 创建设计看板的内存运行时
 * @param options 版本、容量与生命周期配置
 */
export function createDesignDaemonRuntime(options: DesignDaemonRuntimeOptions): DesignDaemonRuntime {
    const boards = new Map<string, HostedBoard>();
    const now = options.now ?? Date.now;
    const maxBoards = options.maxBoards ?? 50;
    const idleMs = options.idleMs ?? 24 * 60 * 60 * 1000;
    const startedAt = now();
    let lastActivity = startedAt;
    let shutdownRequested = false;

    /**
     * 统计全部看板与活动看板
     */
    function counts(): {boards: number; activeBoards: number} {
        return {boards: boards.size, activeBoards: [...boards.values()].filter((board) => board.state !== "done").length};
    }

    /**
     * 发布新看板并替换同目录旧看板
     * @param body 已读取的发布请求
     * @param origin 本地服务地址
     */
    function publish(body: Record<string, unknown>, origin: string): Response {
        if (Object.keys(body).some((key) => !["html", "title"].includes(key))) {
            return jsonError(400, "Unexpected board publication field");
        }
        const loaded = readBoardHtml(body.html);
        const previous = [...boards.values()].filter((board) => board.sourceDir === loaded.sourceDir);
        const replacedActive = previous.filter((board) => board.state !== "done").length;
        if (counts().activeBoards - replacedActive + 1 > maxBoards) {
            return jsonError(503, `Cannot publish: ${maxBoards} active boards already exist`);
        }
        const publishedAt = now();
        const timestamp = new Date(publishedAt).toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
        const id = `b-${timestamp}-${randomBytes(3).toString("hex")}`;
        // 输入读取和容量检查成功后才使旧看板失效
        for (const board of previous) {
            boards.delete(board.id);
        }
        if (boards.size >= maxBoards) {
            const oldest = [...boards.values()].filter((board) => board.state === "done")
                .sort((left, right) => left.lastTouched - right.lastTouched)[0]!;
            boards.delete(oldest.id);
        }
        boards.set(id, {
            id,
            ...loaded,
            state: "serving",
            ...(typeof body.title === "string" ? {title: body.title} : {}),
            publishedAt,
            lastTouched: publishedAt,
        });
        lastActivity = now();
        options.log?.(`published board ${id}`);
        return Response.json({id, url: `${origin}/boards/${id}/`, sourceDir: loaded.sourceDir});
    }

    /**
     * 保存当前看板反馈
     * @param board 当前有效看板
     * @param body 用户提交的反馈
     */
    function feedback(board: HostedBoard, body: Record<string, unknown>): Response {
        if (board.state === "done") {
            return jsonError(409, "This Board has already received a final choice.");
        }
        const parsed = parseDesignFeedback(body);
        try {
            writeDesignFeedback(board.sourceDir, {
                ...parsed,
                boardId: board.id,
                publishedAt: new Date(board.publishedAt).toISOString(),
            });
        } catch (error) {
            return jsonError(500, `Cannot write feedback: ${(error as Error).message}`);
        }
        board.state = parsed.regenerated ? "regenerating" : "done";
        board.lastTouched = now();
        lastActivity = now();
        const action = parsed.regenerated ? "regenerate" : "submitted";
        options.log?.(`feedback board=${board.id} action=${action}`);
        return Response.json({received: true, action});
    }

    /**
     * 重新加载当前看板的 HTML
     * @param board 当前有效看板
     * @param body 重新加载请求
     */
    function reload(board: HostedBoard, body: Record<string, unknown>): Response {
        if (board.state === "done") {
            return jsonError(409, "This Board has a final choice. Publish a new Board to continue.");
        }
        if (Object.keys(body).join(",") !== "html") {
            return jsonError(400, "Reload requires html");
        }
        const loaded = readBoardHtml(body.html);
        if (loaded.sourceDir !== board.sourceDir && !loaded.sourceDir.startsWith(`${board.sourceDir}${sep}`)) {
            return jsonError(403, `HTML path must stay within ${board.sourceDir}`);
        }
        board.htmlContent = loaded.htmlContent;
        board.state = "serving";
        board.lastTouched = now();
        lastActivity = now();
        options.log?.(`reloaded board ${board.id}`);
        return Response.json({reloaded: true});
    }

    /**
     * 路由本地设计看板请求
     * @param request HTTP 请求
     */
    async function fetch(request: Request): Promise<Response> {
        if (!isLoopbackRequest(request)) {
            return jsonError(403, "loopback origin required");
        }
        const url = new URL(request.url);
        if (request.method === "GET" && url.pathname === "/health") {
            return Response.json({ok: true, version: options.runtimeVersion, uptime: Math.max(0, Math.floor((now() - startedAt) / 1000)), ...counts()});
        }
        if (request.method === "GET" && url.pathname === "/api/boards") {
            return Response.json({boards: [...boards.values()].map((board) => ({
                id: board.id,
                sourceDir: board.sourceDir,
                state: board.state,
                ...(board.title === undefined ? {} : {title: board.title}),
                publishedAt: new Date(board.publishedAt).toISOString(),
            }))});
        }
        const matched = BOARD_PATH.exec(url.pathname);
        const board = matched ? boards.get(matched[1]!) : undefined;
        if (matched && !board) {
            return jsonError(404, "board expired");
        }
        if (board && request.method === "GET") {
            const suffix = matched![2] ?? "";
            if (suffix === "") {
                return new Response(null, {status: 301, headers: {Location: `/boards/${board.id}/`}});
            }
            board.lastTouched = now();
            if (suffix === "/") {
                return new Response(board.htmlContent, {headers: {"Content-Type": "text/html; charset=utf-8"}});
            }
            if (suffix === "/api/progress") {
                return Response.json({status: board.state});
            }
        }
        if (request.method === "POST") {
            try {
                const body = await readJsonBody(request);
                // 请求体读完后重新核对有效性，此后同步完成写盘或替换
                if (board && boards.get(board.id) !== board) {
                    return jsonError(404, "board expired");
                }
                if (url.pathname === "/api/boards") {
                    return publish(body, url.origin);
                }
                if (url.pathname === "/shutdown") {
                    if (counts().activeBoards > 0) {
                        return Response.json({error: "Refusing shutdown while active boards exist", activeBoards: counts().activeBoards}, {status: 409});
                    }
                    shutdownRequested = true;
                    options.onShutdown?.();
                    return Response.json({shuttingDown: true});
                }
                if (board && matched![2] === "/api/feedback") {
                    return feedback(board, body);
                }
                if (board && matched![2] === "/api/reload") {
                    return reload(board, body);
                }
            } catch (error) {
                const message = (error as Error).message;
                return jsonError(400, message);
            }
        }
        return new Response("Not found", {status: 404});
    }

    return {
        fetch,
        counts,
        /**
         * 检查空闲期限及活动看板的四小时延长期
         */
        idleCheck(): boolean {
            const idle = now() - lastActivity;
            if (shutdownRequested || idle < idleMs || (counts().activeBoards > 0 && idle < idleMs + 4 * 60 * 60 * 1000)) {
                return false;
            }
            shutdownRequested = true;
            options.log?.("idle shutdown");
            options.onShutdown?.();
            return true;
        },
    };
}

// 已启动守护进程的连接与停止句柄
export interface StartedDesignDaemon {
    port: number;
    /**
     * 停止守护进程并清理发现文件
     */
    stop(): void;
}

/**
 * 启动本地设计守护进程并写入发现文件
 * @param options 版本、监听与生命周期配置
 */
export function startDesignDaemon(options: {
    stateFile: string;
    runtimeVersion: string;
    port?: number;
    idleMs?: number;
    checkMs?: number;
    maxBoards?: number;
    logPath?: string;
    /**
     * 接收守护进程退出状态码
     * @param code 退出状态码
     */
    onExit?: (code: number) => void;
}): StartedDesignDaemon {
    let server: ReturnType<typeof Bun.serve> | null = null;
    let interval: ReturnType<typeof setInterval> | null = null;
    let stopped = false;
    const logPath = options.logPath;
    /**
     * 轮转并追加守护进程日志
     * @param message 日志正文
     */
    function log(message: string): void {
        if (!logPath) {
            return;
        }
        try {
            mkdirSync(dirname(logPath), {recursive: true});
            if (existsSync(logPath) && statSync(logPath).size > 1_000_000) {
                renameSync(logPath, `${logPath}.1`);
            }
            appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`, "utf8");
        } catch {
            // 日志写入失败不阻断守护进程
        }
    }
    /**
     * 收到退出信号后正常停止服务
     */
    function onSignal(): void {
        stop(0);
    }
    /**
     * 停止服务并清理发现文件
     * @param code 退出状态码
     */
    function stop(code = 0): void {
        if (stopped) {
            return;
        }
        stopped = true;
        process.off("SIGTERM", onSignal);
        process.off("SIGINT", onSignal);
        if (interval) {
            clearInterval(interval);
        }
        server?.stop();
        removeDesignDaemonState(options.stateFile);
        log(`stopped code=${code}`);
        options.onExit?.(code);
    }
    const runtime = createDesignDaemonRuntime({
        ...options,
        /**
         * 在响应发出后关闭服务
         */
        onShutdown: () => setTimeout(() => stop(0), 25),
        log,
    });
    server = Bun.serve({hostname: "127.0.0.1", port: options.port ?? 0, fetch: runtime.fetch});
    const port = server.port;
    if (typeof port !== "number") {
        server.stop();
        throw new Error("design daemon did not receive a listening port");
    }
    try {
        writeDesignDaemonState(options.stateFile, {
            pid: process.pid,
            port,
            startedAt: new Date().toISOString(),
            version: options.runtimeVersion,
            serverPath: process.argv[1]!,
            cmdlineMarker: DESIGN_DAEMON_MARKER,
        });
    } catch (error) {
        server.stop();
        throw error;
    }
    interval = setInterval(() => runtime.idleCheck(), options.checkMs ?? 60_000);
    interval.unref();
    log(`started port=${port} version=${options.runtimeVersion}`);
    process.on("SIGTERM", onSignal);
    process.on("SIGINT", onSignal);
    return {port, stop};
}
