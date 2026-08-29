/**
 * @fileoverview 提供本地设计看板守护进程及其 HTTP 运行时
 */

import {createHash, randomBytes, randomUUID} from "node:crypto";
import {
    appendFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    statSync,
} from "node:fs";
import {dirname, sep} from "node:path";

import {
    writeDesignFeedback,
    writeDesignFeedbackPending,
    type DesignFeedback,
} from "./design-artifact.ts";
import {parseDesignFeedback} from "./design-board.ts";
import {
    DESIGN_DAEMON_MARKER,
    removeDesignDaemonState,
    writeDesignDaemonState,
} from "./design-daemon-state.ts";

// 设计看板在守护进程中的生命周期状态
export type DesignBoardState = "serving" | "regenerating" | "done";

// 守护进程托管的单个设计看板
interface HostedBoard {
    id: string;
    token: string;
    runId: string;
    revision: number;
    labels: string[];
    sourceDir: string;
    allowedDir: string;
    htmlContent: string;
    state: DesignBoardState;
    title?: string;
    publishedAt: number;
    lastTouched: number;
}

// 设计守护进程 HTTP 运行时配置
export interface DesignDaemonRuntimeOptions {
    runtimeVersion: string;
    controlToken: string;
    maxBoards?: number;
    bodyLimitBytes?: number;
    idleMs?: number;
    /**
     * 读取当前时间
     *
     * @returns 当前时间戳
     */
    now?: () => number;
    /**
     * 处理守护进程关闭请求
     */
    onShutdown?: () => void;
    /**
     * 记录守护进程运行消息
     *
     * @param message 待记录的消息
     */
    log?: (message: string) => void;
}

// 对外暴露的设计守护进程 HTTP 运行时
export interface DesignDaemonRuntime {
    /**
     * 处理一项本地 HTTP 请求
     *
     * @param request 待处理的请求
     * @returns 守护进程响应
     */
    fetch(request: Request): Promise<Response>;
    /**
     * 检查守护进程是否满足空闲关闭条件
     *
     * @returns 是否已触发空闲关闭
     */
    idleCheck(): boolean;
    /**
     * 统计全部看板与活动看板数量
     *
     * @returns 看板数量统计
     */
    counts(): {boards: number; activeBoards: number};
}

// 设计看板路由及其可选子路径
const BOARD_PATH = /^\/boards\/([a-zA-Z0-9_-]+)(\/.*)?$/;

/**
 * 创建统一格式的 JSON 错误响应
 *
 * @param status HTTP 状态码
 * @param error 错误消息
 * @returns JSON 错误响应
 */
function jsonError(status: number, error: string): Response {
    return Response.json({error}, {status});
}

/**
 * 将请求体解析异常转换为固定错误响应
 *
 * @param error 请求体解析异常
 * @returns 请求体过大或格式错误响应
 */
function jsonBodyError(error: unknown): Response {
    if ((error as Error).message === "PAYLOAD_TOO_LARGE") {
        return jsonError(413, "Request body exceeds the size limit");
    }
    return jsonError(400, "Invalid JSON");
}

/**
 * 验证请求仅来自本机且来源头与目标一致
 *
 * @param request 待验证的请求
 * @returns 请求是否满足本机来源约束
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
 * 在字节上限内读取并解析 JSON 请求体
 *
 * @param request 待读取的请求
 * @param limit 最大请求体字节数
 * @returns 解析后的 JSON 值
 */
async function readJsonBody(request: Request, limit: number): Promise<unknown> {
    const declared = request.headers.get("Content-Length");
    if (declared !== null && Number.parseInt(declared, 10) > limit) {
        throw new Error("PAYLOAD_TOO_LARGE");
    }
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > limit) {
        throw new Error("PAYLOAD_TOO_LARGE");
    }
    if (text.trim() === "") {
        return {};
    }
    try {
        return JSON.parse(text) as unknown;
    } catch {
        throw new Error("INVALID_JSON");
    }
}

/**
 * 将普通对象值收窄为记录
 *
 * @param value 待检查的值
 * @returns 记录对象，类型不匹配时返回 null
 */
function record(value: unknown): Record<string, unknown> | null {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return null;
    }
    return value as Record<string, unknown>;
}

/**
 * 解析并验证 HTML 文件的真实路径
 *
 * @param path HTML 文件路径
 * @returns 文件真实路径及其所在目录
 */
function safeRealFile(path: string): {file: string; dir: string} {
    if (!path || !existsSync(path)) {
        throw new Error(`HTML file not found: ${path}`);
    }
    const file = realpathSync(path);
    if (!statSync(file).isFile()) {
        throw new Error(`HTML path must be a file: ${path}`);
    }
    return {file, dir: realpathSync(dirname(file))};
}

/**
 * 计算设计看板 HTML 的字节摘要
 * @param content HTML 正文
 * @returns SHA-256 小写十六进制摘要
 */
function htmlSha256(content: string): string {
    return createHash("sha256").update(content).digest("hex");
}

/**
 * 判断文件是否位于指定目录内
 *
 * @param path 文件路径
 * @param directory 允许的目录
 * @returns 文件是否位于目录内部
 */
function insideDirectory(path: string, directory: string): boolean {
    return path.startsWith(`${directory}${sep}`);
}

/**
 * 生成新的设计看板能力令牌
 *
 * @returns URL 安全的随机令牌
 */
function token(): string {
    return randomBytes(24).toString("base64url");
}

/**
 * 统计尚未完成的设计看板
 *
 * @param boards 全部托管看板
 * @returns 活动看板数量
 */
function activeCount(boards: Map<string, HostedBoard>): number {
    let count = 0;
    for (const board of boards.values()) {
        if (board.state !== "done") {
            count += 1;
        }
    }
    return count;
}

/**
 * 校验请求是否携带指定看板的能力令牌
 *
 * @param request 待验证的请求
 * @param board 目标看板
 * @returns 请求是否获得看板访问权限
 */
function boardAuthorized(request: Request, board: HostedBoard): boolean {
    const urlToken = new URL(request.url).searchParams.get("token");
    return request.headers.get("x-parax-design-token") === board.token
        || urlToken === board.token;
}

/**
 * 创建隔离在内存中的设计守护进程 HTTP 运行时
 *
 * @param options 运行时版本、容量、超时与回调配置
 * @returns 可处理请求、检查空闲状态并统计看板的运行时
 */
export function createDesignDaemonRuntime(options: DesignDaemonRuntimeOptions): DesignDaemonRuntime {
    const boards = new Map<string, HostedBoard>();
    const now = options.now ?? Date.now;
    const maxBoards = options.maxBoards ?? 50;
    const bodyLimit = options.bodyLimitBytes ?? 64 * 1024;
    const idleMs = options.idleMs ?? 24 * 60 * 60 * 1000;
    const startedAt = now();
    let lastActivity = startedAt;
    let shutdownRequested = false;

    /**
     * 更新最近活动时间
     */
    const touch = (): void => {
        lastActivity = now();
    };
    /**
     * 统计全部看板与活动看板数量
     *
     * @returns 看板数量统计
     */
    const counts = (): {boards: number; activeBoards: number} => ({
        boards: boards.size,
        activeBoards: activeCount(boards),
    });

    /**
     * 校验并发布新的设计看板
     *
     * @param request 发布请求
     * @param origin 本地服务来源地址
     * @returns 发布结果或校验错误响应
     */
    async function publish(request: Request, origin: string): Promise<Response> {
        let body: Record<string, unknown>;
        try {
            const parsed = await readJsonBody(request, bodyLimit);
            const object = record(parsed);
            if (object === null) {
                return jsonError(400, "Expected a JSON object");
            }
            body = object;
        } catch (error) {
            return jsonBodyError(error);
        }
        const allowedFields = new Set([
            "html",
            "htmlSha256",
            "runId",
            "revision",
            "labels",
            "title",
            "capabilityToken",
        ]);
        if (Object.keys(body).some((field) => !allowedFields.has(field))) {
            return jsonError(400, "Unexpected board publication field");
        }
        const html = typeof body.html === "string" ? body.html : "";
        let resolved: {file: string; dir: string};
        try {
            resolved = safeRealFile(html);
        } catch (error) {
            return jsonError(400, (error as Error).message);
        }
        const runId = typeof body.runId === "string" ? body.runId.trim() : "";
        const revision = body.revision;
        let labels: string[] = [];
        if (Array.isArray(body.labels)) {
            labels = [...new Set(body.labels.filter(
                (value): value is string => (
                    typeof value === "string" && value.length > 0
                ),
            ))];
        }
        if (!runId) {
            return jsonError(400, "runId is required");
        }
        if (!Number.isInteger(revision) || (revision as number) < 1) {
            return jsonError(400, "revision must be a positive integer");
        }
        if (labels.length === 0) {
            return jsonError(400, "labels must contain at least one variant");
        }
        let requestedToken: string | null = null;
        if (
            typeof body.capabilityToken === "string"
            && body.capabilityToken.length >= 16
        ) {
            requestedToken = body.capabilityToken;
        }
        const title = typeof body.title === "string" ? body.title : undefined;
        const requestedHtmlSha256 = typeof body.htmlSha256 === "string"
            ? body.htmlSha256
            : "";
        if (!/^[a-f0-9]{64}$/.test(requestedHtmlSha256)) {
            return jsonError(400, "htmlSha256 must be a SHA-256 digest");
        }
        const htmlContent = readFileSync(resolved.file, "utf8");
        if (htmlSha256(htmlContent) !== requestedHtmlSha256) {
            return jsonError(409, "HTML bytes changed before board publication");
        }
        for (const board of boards.values()) {
            if (board.sourceDir === resolved.dir && board.state !== "done") {
                const exact = board.runId === runId
                    && board.revision === revision
                    && board.title === title
                    && board.htmlContent === htmlContent
                    && board.labels.length === labels.length
                    && board.labels.every(
                        (label, index) => label === labels[index],
                    )
                    && (requestedToken === null || board.token === requestedToken);
                if (exact) {
                    return Response.json({
                        id: board.id,
                        url: `${origin}/boards/${board.id}/?token=${encodeURIComponent(board.token)}`,
                        token: board.token,
                        revision: board.revision,
                        sourceDir: board.sourceDir,
                    });
                }
                return Response.json({
                    error: "Source directory already has an active board",
                    existing: {
                        id: board.id,
                        revision: board.revision,
                    },
                }, {status: 409});
            }
        }
        if (activeCount(boards) >= maxBoards) {
            return jsonError(503, `Cannot publish: ${maxBoards} active boards already exist`);
        }
        const id = `b-${randomUUID()}`;
        const capabilityToken = requestedToken ?? token();
        const publishedAt = now();
        const board: HostedBoard = {
            id,
            token: capabilityToken,
            runId,
            revision: revision as number,
            labels,
            sourceDir: resolved.dir,
            allowedDir: resolved.dir,
            htmlContent,
            state: "serving",
            title,
            publishedAt,
            lastTouched: publishedAt,
        };
        boards.set(id, board);
        touch();
        options.log?.(`published board ${id} revision=${board.revision}`);
        return Response.json({
            id,
            url: `${origin}/boards/${id}/?token=${encodeURIComponent(capabilityToken)}`,
            token: capabilityToken,
            revision: board.revision,
            sourceDir: board.sourceDir,
        });
    }

    /**
     * 校验并持久化看板反馈
     *
     * @param board 目标看板
     * @param request 反馈请求
     * @returns 反馈处理结果或校验错误响应
     */
    async function feedback(board: HostedBoard, request: Request): Promise<Response> {
        let raw: unknown;
        try {
            raw = await readJsonBody(request, bodyLimit);
        } catch (error) {
            return jsonBodyError(error);
        }
        let parsed: DesignFeedback;
        try {
            parsed = parseDesignFeedback(raw, {
                runId: board.runId,
                revision: board.revision,
                labels: board.labels,
            });
        } catch (error) {
            const message = (error as Error).message;
            return jsonError(/revision/i.test(message) ? 409 : 400, message);
        }
        const augmented = {
            version: 1 as const,
            ...parsed,
            boardId: board.id,
            publishedAt: new Date(board.publishedAt).toISOString(),
        };
        try {
            if (parsed.action === "submit") {
                writeDesignFeedback(board.sourceDir, augmented);
            } else {
                writeDesignFeedbackPending(board.sourceDir, augmented);
            }
        } catch (error) {
            options.log?.(`feedback write failed board=${board.id}`);
            return jsonError(500, `Cannot write feedback: ${(error as Error).message}`);
        }
        if (parsed.action === "submit") {
            board.state = "done";
        } else {
            board.state = "regenerating";
        }
        board.lastTouched = now();
        touch();
        let action: string = parsed.action;
        if (parsed.action === "submit") {
            action = "submitted";
        }
        options.log?.(`feedback board=${board.id} action=${action} revision=${board.revision}`);
        return Response.json({received: true, action, revision: board.revision});
    }

    /**
     * 校验并重新加载看板 HTML
     *
     * @param board 目标看板
     * @param request 重新加载请求
     * @returns 新版本信息或校验错误响应
     */
    async function reload(board: HostedBoard, request: Request): Promise<Response> {
        let body: Record<string, unknown>;
        try {
            const parsed = record(await readJsonBody(request, bodyLimit));
            if (parsed === null) {
                return jsonError(400, "Expected a JSON object");
            }
            body = parsed;
        } catch (error) {
            return jsonBodyError(error);
        }
        if (Object.keys(body).sort().join(",") !== "html,htmlSha256,revision") {
            return jsonError(400, "Reload requires html, htmlSha256, and revision");
        }
        const requestedRevision = body.revision;
        const html = typeof body.html === "string" ? body.html : "";
        let resolved: {file: string; dir: string};
        try {
            resolved = safeRealFile(html);
        } catch (error) {
            return jsonError(400, (error as Error).message);
        }
        if (!insideDirectory(resolved.file, board.allowedDir)) {
            return jsonError(403, `HTML path must stay within ${board.allowedDir}`);
        }
        const htmlContent = readFileSync(resolved.file, "utf8");
        if (
            typeof body.htmlSha256 !== "string"
            || !/^[a-f0-9]{64}$/.test(body.htmlSha256)
            || htmlSha256(htmlContent) !== body.htmlSha256
        ) {
            return jsonError(409, "HTML bytes changed before board reload");
        }
        if (requestedRevision !== board.revision) {
            if (
                requestedRevision === board.revision - 1
                && htmlContent === board.htmlContent
            ) {
                return Response.json({reloaded: true, revision: board.revision});
            }
            return jsonError(409, "board revision is stale");
        }
        board.htmlContent = htmlContent;
        board.revision += 1;
        board.state = "serving";
        board.lastTouched = now();
        touch();
        options.log?.(`reloaded board ${board.id} revision=${board.revision}`);
        return Response.json({reloaded: true, revision: board.revision});
    }

    /**
     * 校验控制令牌并请求守护进程关闭
     *
     * @param request 关闭请求
     * @returns 关闭确认或拒绝响应
     */
    async function shutdown(request: Request): Promise<Response> {
        if (request.headers.get("x-parax-design-control") !== options.controlToken) {
            return jsonError(403, "invalid daemon control token");
        }
        let force = false;
        try {
            const body = record(await readJsonBody(request, bodyLimit));
            force = body?.force === true;
        } catch (error) {
            return jsonBodyError(error);
        }
        if (activeCount(boards) > 0 && !force) {
            return Response.json({
                error: "Refusing shutdown while active boards exist",
                activeBoards: activeCount(boards),
            }, {status: 409});
        }
        shutdownRequested = true;
        options.log?.(`shutdown requested force=${force}`);
        options.onShutdown?.();
        return Response.json({shuttingDown: true});
    }

    /**
     * 路由并处理设计守护进程的 HTTP 请求
     *
     * @param request 待处理的请求
     * @returns 对应路由的响应
     */
    async function fetch(request: Request): Promise<Response> {
        if (!isLoopbackRequest(request)) {
            return jsonError(403, "loopback origin required");
        }
        const url = new URL(request.url);
        if (request.method === "GET" && url.pathname === "/health") {
            return Response.json({
                ok: true,
                runtimeVersion: options.runtimeVersion,
                uptime: Math.max(0, Math.floor((now() - startedAt) / 1000)),
                ...counts(),
            });
        }
        if (request.method === "GET" && url.pathname === "/api/boards") {
            const listedBoards = [...boards.values()].map((board) => ({
                id: board.id,
                runId: board.runId,
                revision: board.revision,
                state: board.state,
                title: board.title,
                publishedAt: new Date(board.publishedAt).toISOString(),
            }));
            return Response.json({boards: listedBoards});
        }
        if (request.method === "POST" && url.pathname === "/api/boards") {
            return publish(request, url.origin);
        }
        if (request.method === "POST" && url.pathname === "/shutdown") {
            return shutdown(request);
        }
        const matched = BOARD_PATH.exec(url.pathname);
        if (matched) {
            const board = boards.get(matched[1]!);
            if (!board) {
                return jsonError(404, "board not found");
            }
            if (!boardAuthorized(request, board)) {
                return jsonError(403, "invalid board capability token");
            }
            const suffix = matched[2] ?? "";
            if (request.method === "GET" && suffix === "") {
                return new Response(null, {
                    status: 301,
                    headers: {
                        Location: `/boards/${board.id}/?token=${encodeURIComponent(board.token)}`,
                    },
                });
            }
            if (request.method === "GET" && suffix === "/") {
                board.lastTouched = now();
                return new Response(board.htmlContent, {
                    headers: {
                        "Content-Type": "text/html; charset=utf-8",
                    },
                });
            }
            if (request.method === "GET" && suffix === "/api/progress") {
                board.lastTouched = now();
                return Response.json({status: board.state, revision: board.revision});
            }
            if (request.method === "POST" && suffix === "/api/feedback") {
                return feedback(board, request);
            }
            if (request.method === "POST" && suffix === "/api/reload") {
                return reload(board, request);
            }
        }
        return new Response("Not found", {status: 404});
    }

    return {
        fetch,
        /**
         * 在无活动看板且超过空闲期限时触发关闭
         *
         * @returns 是否已触发空闲关闭
         */
        idleCheck(): boolean {
            if (
                shutdownRequested
                || now() - lastActivity < idleMs
                || activeCount(boards) > 0
            ) {
                return false;
            }
            shutdownRequested = true;
            options.log?.("idle shutdown");
            options.onShutdown?.();
            return true;
        },
        counts,
    };
}

// 已启动守护进程的连接与停止句柄
export interface StartedDesignDaemon {
    port: number;
    controlToken: string;
    /**
     * 停止守护进程并清理状态
     */
    stop(): void;
}

/**
 * 启动本地设计守护进程并持久化其连接状态
 *
 * @param options 状态文件、运行时版本、监听与生命周期配置
 * @returns 已启动守护进程的连接与停止句柄
 */
export function startDesignDaemon(options: {
    stateFile: string;
    runtimeVersion: string;
    port?: number;
    idleMs?: number;
    checkMs?: number;
    maxBoards?: number;
    bodyLimitBytes?: number;
    logPath?: string;
    /**
     * 接收守护进程停止状态码
     *
     * @param code 守护进程停止状态码
     */
    onExit?: (code: number) => void;
}): StartedDesignDaemon {
    const controlToken = token();
    let server: ReturnType<typeof Bun.serve> | null = null;
    let interval: ReturnType<typeof setInterval> | null = null;
    let stopped = false;
    const logPath = options.logPath;
    /**
     * 轮转并追加守护进程日志
     *
     * @param message 待记录的消息
     */
    const log = (message: string): void => {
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
            // 日志写入失败不得阻断守护进程
        }
    };
    /**
     * 停止服务并清理状态文件
     *
     * @param code 传递给退出回调的状态码
     */
    const stop = (code = 0): void => {
        if (stopped) {
            return;
        }
        stopped = true;
        if (interval) {
            clearInterval(interval);
        }
        try {
            server?.stop();
        } catch {
            // 服务已停止时继续清理持久化状态
        }
        removeDesignDaemonState(options.stateFile);
        log(`stopped code=${code}`);
        options.onExit?.(code);
    };
    const runtime = createDesignDaemonRuntime({
        runtimeVersion: options.runtimeVersion,
        controlToken,
        maxBoards: options.maxBoards,
        bodyLimitBytes: options.bodyLimitBytes,
        idleMs: options.idleMs,
        /**
         * 调度设计守护进程关闭
         */
        onShutdown: () => setTimeout(() => stop(0), 25),
        log,
    });
    server = Bun.serve({
        hostname: "127.0.0.1",
        port: options.port ?? 0,
        fetch: runtime.fetch,
    });
    const port = server.port;
    if (typeof port !== "number") {
        server.stop();
        throw new Error("design daemon did not receive a listening port");
    }
    writeDesignDaemonState(options.stateFile, {
        version: 1,
        pid: process.pid,
        port,
        startedAt: new Date().toISOString(),
        runtimeVersion: options.runtimeVersion,
        commandMarker: DESIGN_DAEMON_MARKER,
        controlToken,
    });
    interval = setInterval(() => runtime.idleCheck(), options.checkMs ?? 60_000);
    log(`started port=${server.port} version=${options.runtimeVersion}`);
    process.on("SIGTERM", () => stop(0));
    process.on("SIGINT", () => stop(0));
    return {
        port,
        controlToken,
        /**
         * 停止设计守护进程
         */
        stop: () => stop(0),
    };
}
