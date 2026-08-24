import {randomBytes} from "node:crypto";
import {appendFileSync, existsSync, mkdirSync, renameSync, statSync} from "node:fs";
import {dirname} from "node:path";

import {parseBrowserRequest, type BrowserRequest} from "./browser-commands.ts";
import {
    BROWSER_DAEMON_MARKER,
    removeBrowserState,
    writeBrowserState,
} from "./browser-state.ts";

export interface BrowserDaemonRuntimeOptions {
    runtimeVersion: string;
    controlToken: string;
    execute(request: BrowserRequest): Promise<unknown>;
    isActive?: () => boolean;
    bodyLimitBytes?: number;
    idleMs?: number;
    now?: () => number;
    onShutdown?: () => void;
}

export interface BrowserDaemonRuntime {
    fetch(request: Request): Promise<Response>;
    idleCheck(): boolean;
}

const LOOPBACK = "127.0.0.1";

function jsonError(status: number, error: string): Response {
    return Response.json({ok: false, error}, {status});
}

async function body(request: Request, limit: number): Promise<unknown> {
    const contentLength = request.headers.get("content-length");
    if (contentLength !== null) {
        const declared = Number(contentLength);
        if (!Number.isInteger(declared) || declared < 0) {throw new Error("INVALID_BODY");}
        if (declared > limit) {throw new Error("TOO_LARGE");}
    }
    const text = await request.text();
    if (Buffer.byteLength(text) > limit) {throw new Error("TOO_LARGE");}
    try {
        return text ? JSON.parse(text) as unknown : {};
    } catch {
        throw new Error("INVALID_JSON");
    }
}

function bodyError(error: unknown): Response {
    return jsonError((error as Error).message === "TOO_LARGE" ? 413 : 400, "Invalid request body");
}

function parseStopRequest(value: unknown): {force: boolean} {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("INVALID_STOP");
    }
    const request = value as Record<string, unknown>;
    if (Object.keys(request).some((key) => key !== "force")) {throw new Error("INVALID_STOP");}
    if (Object.hasOwn(request, "force") && typeof request.force !== "boolean") {throw new Error("INVALID_STOP");}
    return {force: request.force === true};
}

export function createBrowserDaemonRuntime(options: BrowserDaemonRuntimeOptions): BrowserDaemonRuntime {
    const now = options.now ?? Date.now;
    const started = now();
    const limit = options.bodyLimitBytes ?? 1024 * 1024;
    const idleMs = options.idleMs ?? 30 * 60_000;
    let lastActivity = started;
    let stopping = false;
    const authorized = (request: Request): boolean =>
        request.headers.get("x-parax-browser-control") === options.controlToken;

    return {
        async fetch(request): Promise<Response> {
            const url = new URL(request.url);
            const origin = request.headers.get("origin");
            if (![LOOPBACK, "localhost"].includes(url.hostname) || (origin && origin !== url.origin)) {
                return jsonError(403, "Loopback origin required");
            }
            if (request.method === "GET" && url.pathname === "/health") {
                return Response.json({
                    ok: true,
                    runtimeVersion: options.runtimeVersion,
                    uptime: Math.floor((now() - started) / 1000),
                    active: options.isActive?.() ?? false,
                    stopping,
                });
            }
            if (!authorized(request)) {return jsonError(403, "Invalid browser control token");}
            if (stopping) {return jsonError(503, "Browser daemon is stopping");}

            if (request.method === "POST" && url.pathname === "/command") {
                let requestBody: unknown;
                try {
                    requestBody = await body(request, limit);
                } catch (error) {
                    return bodyError(error);
                }
                try {
                    lastActivity = now();
                    const result = await options.execute(parseBrowserRequest(requestBody));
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
                options.onShutdown?.();
                return Response.json({ok: true, stopping: true});
            }
            return jsonError(404, "Not found");
        },

        idleCheck(): boolean {
            if (stopping || (options.isActive?.() ?? false) || now() - lastActivity < idleMs) {return false;}
            stopping = true;
            options.onShutdown?.();
            return true;
        },
    };
}

export interface StartBrowserDaemonOptions {
    slug: string;
    stateFile: string;
    runtimeVersion: string;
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

export function startBrowserDaemon(options: StartBrowserDaemonOptions): {
    port: number;
    controlToken: string;
    stop(code?: number): Promise<void>;
} {
    const controlToken = randomBytes(24).toString("base64url");
    let server: ReturnType<typeof Bun.serve>;
    let interval: ReturnType<typeof setInterval>;
    let stopPromise: Promise<void> | null = null;

    const log = (message: string): void => {
        if (!options.logPath) {return;}
        try {
            mkdirSync(dirname(options.logPath), {recursive: true, mode: 0o700});
            if (existsSync(options.logPath) && statSync(options.logPath).size > 1_000_000) {
                renameSync(options.logPath, `${options.logPath}.1`);
            }
            appendFileSync(options.logPath, `[${new Date().toISOString()}] ${message}\n`, {
                encoding: "utf8",
                mode: 0o600,
            });
        } catch {}
    };

    const signalHandlers = new Map<NodeJS.Signals, () => void>();
    const stop = (code = 0): Promise<void> => {
        if (stopPromise) {return stopPromise;}
        stopPromise = (async () => {
            clearInterval(interval);
            for (const [signal, handler] of signalHandlers) {process.off(signal, handler);}
            try {
                await options.manager.stop();
            } catch {}
            try {
                server.stop(true);
            } catch {}
            removeBrowserState(options.stateFile);
            log(`stopped code=${code}`);
            options.onExit?.(code);
        })();
        return stopPromise;
    };

    const runtime = createBrowserDaemonRuntime({
        runtimeVersion: options.runtimeVersion,
        controlToken,
        idleMs: options.idleMs,
        execute: (request) => options.manager.execute(request),
        isActive: () => options.manager.isActive(),
        onShutdown: () => setTimeout(() => void stop(0), 0),
    });
    server = Bun.serve({hostname: LOOPBACK, port: options.port ?? 0, fetch: runtime.fetch});
    const port = server.port;
    if (typeof port !== "number") {
        server.stop(true);
        throw new Error("Browser daemon did not receive a listening port");
    }

    try {
        writeBrowserState(options.stateFile, {
            version: 1,
            slug: options.slug,
            pid: process.pid,
            port,
            startedAt: new Date().toISOString(),
            runtimeVersion: options.runtimeVersion,
            commandMarker: BROWSER_DAEMON_MARKER,
            controlToken,
        });
    } catch (error) {
        server.stop(true);
        throw error;
    }

    interval = setInterval(() => runtime.idleCheck(), 1000);
    interval.unref();
    for (const signal of ["SIGTERM", "SIGINT"] as const) {
        const handler = (): void => { void stop(0); };
        signalHandlers.set(signal, handler);
        process.once(signal, handler);
    }
    return {port, controlToken, stop};
}
