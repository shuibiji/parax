/**
 * @fileoverview 提供本地浏览器守护进程的请求处理和生命周期控制
 */

import {randomBytes} from "node:crypto";

import {parseBrowserRequest, type BrowserRequest} from "./browser-commands.ts";
import {appendBrowserRuntimeLog} from "./browser-logs.ts";
import {
    BROWSER_DAEMON_MARKER,
    removeBrowserState,
    writeBrowserState,
    type BrowserDaemonState,
} from "./browser-state.ts";

/**
 * 浏览器守护进程运行选项
 */
interface BrowserDaemonRuntimeOptions {
    runtimeVersion: string;
    launchTarget?: Record<string, string>;
    controlToken: string;
    execute(request: BrowserRequest): Promise<unknown>;
    isActive?: () => boolean;
    bodyLimitBytes?: number;
    idleMs?: number;
    now?: () => number;
    onShutdown?: () => void | Promise<void>;
}

/**
 * 浏览器守护进程请求和空闲检查接口
 */
interface BrowserDaemonRuntime {
    fetch(request: Request, server?: Pick<Bun.Server<unknown>, "timeout">): Promise<Response>;
    idleCheck(): boolean;
}

// 守护进程只监听本机回环地址
const LOOPBACK = "127.0.0.1";

/**
 * 构建统一 JSON 错误响应
 * @param status HTTP 状态码
 * @param error 错误消息
 * @returns JSON 响应
 */
function jsonError(status: number, error: string): Response {
    return Response.json({ok: false, error}, {status});
}

/**
 * 读取并解析带大小上限的请求正文
 * @param request HTTP 请求
 * @param limit 最大字节数
 * @returns 已解析正文
 */
async function body(request: Request, limit: number): Promise<unknown> {
    const contentLength = request.headers.get("content-length");
    if (contentLength !== null) {
        const declared = Number(contentLength);
        if (!Number.isInteger(declared) || declared < 0) {
            throw new Error("INVALID_BODY");
        }
        if (declared > limit) {
            throw new Error("TOO_LARGE");
        }
    }
    const text = await request.text();
    if (Buffer.byteLength(text) > limit) {
        throw new Error("TOO_LARGE");
    }
    try {
        return text ? JSON.parse(text) as unknown : {};
    } catch {
        throw new Error("INVALID_JSON");
    }
}

/**
 * 把正文解析错误转换为 HTTP 响应
 * @param error 正文解析错误
 * @returns HTTP 错误响应
 */
function bodyError(error: unknown): Response {
    return jsonError((error as Error).message === "TOO_LARGE" ? 413 : 400, "Invalid request body");
}

/**
 * 校验停止请求正文
 * @param value 待校验正文
 * @returns 强制停止选项
 */
function parseStopRequest(value: unknown): {force: boolean} {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("INVALID_STOP");
    }
    const request = value as Record<string, unknown>;
    if (Object.keys(request).some((key) => key !== "force")) {
        throw new Error("INVALID_STOP");
    }
    if (Object.hasOwn(request, "force") && typeof request.force !== "boolean") {
        throw new Error("INVALID_STOP");
    }
    return {force: request.force === true};
}

/**
 * 创建浏览器守护进程的请求运行时
 * @param options 运行版本令牌命令和生命周期选项
 * @returns 请求处理和空闲检查接口
 */
export function createBrowserDaemonRuntime(options: BrowserDaemonRuntimeOptions): BrowserDaemonRuntime {
    const now = options.now ?? Date.now;
    const started = now();
    const limit = options.bodyLimitBytes ?? 1024 * 1024;
    const idleMs = options.idleMs ?? 30 * 60_000;
    let lastActivity = started;
    let stopping = false;
    /**
     * 校验浏览器控制令牌
     * @param request HTTP 请求
     * @returns 令牌是否有效
     */
    const authorized = (request: Request): boolean =>
        request.headers.get("x-parax-browser-control") === options.controlToken;

    return {
        /**
         * 处理守护进程 HTTP 请求
         * @param request HTTP 请求
         * @param server 当前请求所属的服务
         * @returns HTTP 响应
         */
        async fetch(request, server): Promise<Response> {
            const url = new URL(request.url);
            const origin = request.headers.get("origin");
            if (![LOOPBACK, "localhost"].includes(url.hostname) || (origin && origin !== url.origin)) {
                return jsonError(403, "Loopback origin required");
            }
            if (request.method === "GET" && url.pathname === "/health") {
                return Response.json({
                    ok: true,
                    runtimeVersion: options.runtimeVersion,
                    ...(authorized(request) ? {launchTarget: options.launchTarget} : {}),
                    uptime: Math.floor((now() - started) / 1000),
                    active: options.isActive?.() ?? false,
                    stopping,
                });
            }
            if (!authorized(request)) {
                return jsonError(403, "Invalid browser control token");
            }
            if (stopping) {
                return jsonError(503, "Browser daemon is stopping");
            }

            if (request.method === "POST" && url.pathname === "/command") {
                let requestBody: unknown;
                try {
                    requestBody = await body(request, limit);
                } catch (error) {
                    return bodyError(error);
                }
                try {
                    lastActivity = now();
                    const command = parseBrowserRequest(requestBody);
                    // 合法等待最长 300 秒，超过 Bun 的 255 秒上限，执行期间由客户端控制超时
                    server?.timeout(request, 0);
                    const result = await options.execute(command);
                    return Response.json({ok: true, result});
                } catch (error) {
                    return jsonError(400, (error as Error).message);
                } finally {
                    lastActivity = now();
                }
            }

            if (request.method === "POST" && url.pathname === "/stop") {
                let parsed: {force: boolean};
                try {
                    parsed = parseStopRequest(await body(request, limit));
                } catch (error) {
                    return bodyError(error);
                }
                if ((options.isActive?.() ?? false) && !parsed.force) {
                    return jsonError(409, "Refusing stop while browser work is active");
                }
                stopping = true;
                try {
                    await options.onShutdown?.();
                } catch (error) {
                    stopping = false;
                    return jsonError(500, (error as Error).message);
                }
                return Response.json({ok: true, stopping: true});
            }
            return jsonError(404, "Not found");
        },

        /**
         * 检查守护进程是否超过空闲期限
         * @returns 是否已触发停止
         */
        idleCheck(): boolean {
            if (
                stopping
                || (options.isActive?.() ?? false)
                || now() - lastActivity < idleMs
            ) {
                return false;
            }
            stopping = true;
            void Promise.resolve(options.onShutdown?.()).catch((error: Error) => {
                stopping = false;
                console.error(error.message);
            });
            return true;
        },
    };
}

/**
 * 启动浏览器守护进程的选项
 */
interface StartBrowserDaemonOptions {
    slug: string;
    stateFile: string;
    runtimeVersion: string;
    launchTarget?: Record<string, string>;
    manager: {
        execute(request: BrowserRequest): Promise<unknown>;
        isActive(): boolean;
        stop(): Promise<void>;
    };
    port?: number;
    idleMs?: number;
    logPath?: string;
    onExit?: (code: number) => void;
}

/**
 * 启动浏览器守护进程并写入运行状态
 * @param options 项目状态浏览器管理器和生命周期选项
 * @returns 监听端口控制令牌和停止函数
 */
export function startBrowserDaemon(options: StartBrowserDaemonOptions): {
    port: number;
    controlToken: string;
    stop(code?: number): Promise<void>;
} {
    const controlToken = randomBytes(24).toString("base64url");
    let publishedState: BrowserDaemonState | null = null;
    let stopPromise: Promise<void> | null = null;

    /**
     * 追加守护进程日志并轮换过大的旧日志
     * @param message 日志消息
     */
    const log = (message: string): void => {
        if (!options.logPath) {
            return;
        }
        try {
            appendBrowserRuntimeLog(options.logPath, message);
        } catch {
            // 诊断日志失败不影响守护进程运行
        }
    };

    const signalHandlers = new Map<NodeJS.Signals, () => void>();

    /**
     * 停止浏览器管理器和本地服务
     * @param code 退出码
     * @returns 停止操作
     */
    const stop = (code = 0): Promise<void> => {
        if (stopPromise) {
            return stopPromise;
        }
        stopPromise = (async () => {
            await options.manager.stop();
            removeBrowserState(options.stateFile, publishedState ?? undefined);
            server.stop(false);
            clearInterval(interval);
            for (const [signal, handler] of signalHandlers) {
                process.off(signal, handler);
            }
            log(`stopped code=${code}`);
            if (options.onExit) {
                setTimeout(() => options.onExit!(code), 0);
            }
        })().catch((error) => {
            log(`stop failed: ${(error as Error).message.replace(/[\r\n]+/g, " ")}`);
            stopPromise = null;
            throw error;
        });
        return stopPromise;
    };

    const runtime = createBrowserDaemonRuntime({
        runtimeVersion: options.runtimeVersion,
        controlToken,
        launchTarget: options.launchTarget,
        idleMs: options.idleMs,
        /**
         * 执行浏览器管理命令
         * @param request 浏览器命令请求
         * @returns 命令执行结果
         */
        execute: (request) => options.manager.execute(request),
        /**
         * 判断浏览器管理器是否正在工作
         * @returns 是否存在活动任务
         */
        isActive: () => options.manager.isActive(),
        /**
         * 调度守护进程关闭
         */
        onShutdown: () => stop(0),
    });
    const server = Bun.serve({hostname: LOOPBACK, port: options.port ?? 0, fetch: runtime.fetch});
    const port = server.port;
    if (typeof port !== "number") {
        server.stop(true);
        throw new Error("Browser daemon did not receive a listening port");
    }

    publishedState = {
        version: 1,
        slug: options.slug,
        pid: process.pid,
        port,
        startedAt: new Date().toISOString(),
        runtimeVersion: options.runtimeVersion,
        commandMarker: BROWSER_DAEMON_MARKER,
        controlToken,
    };
    try {
        writeBrowserState(options.stateFile, publishedState);
    } catch (error) {
        server.stop(true);
        throw error;
    }

    const interval = setInterval(() => runtime.idleCheck(), 1000);
    interval.unref();
    for (const signal of ["SIGTERM", "SIGINT"] as const) {
        /**
         * 响应进程终止信号
         */
        const handler = (): void => {
            void stop(0).catch((error: Error) => console.error(error.message));
        };
        signalHandlers.set(signal, handler);
        process.on(signal, handler);
    }
    return {port, controlToken, stop};
}
