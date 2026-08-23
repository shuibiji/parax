import {randomBytes, randomUUID} from "node:crypto";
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

export type DesignBoardState = "serving" | "regenerating" | "done";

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

export interface DesignDaemonRuntimeOptions {
    runtimeVersion: string;
    controlToken: string;
    maxBoards?: number;
    bodyLimitBytes?: number;
    idleMs?: number;
    now?: () => number;
    onShutdown?: () => void;
    log?: (message: string) => void;
}

export interface DesignDaemonRuntime {
    fetch(request: Request): Promise<Response>;
    idleCheck(): boolean;
    counts(): {boards: number; activeBoards: number};
}

const BOARD_PATH = /^\/boards\/([a-zA-Z0-9_-]+)(\/.*)?$/;

function jsonError(status: number, error: string): Response {
    return Response.json({error}, {status});
}

function isLoopbackRequest(request: Request): boolean {
    const url = new URL(request.url);
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {return false;}
    const origin = request.headers.get("Origin");
    return origin === null || origin === url.origin;
}

async function readJsonBody(request: Request, limit: number): Promise<unknown> {
    const declared = request.headers.get("Content-Length");
    if (declared !== null && Number.parseInt(declared, 10) > limit) {
        throw new Error("PAYLOAD_TOO_LARGE");
    }
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > limit) {throw new Error("PAYLOAD_TOO_LARGE");}
    if (text.trim() === "") {return {};}
    try {
        return JSON.parse(text) as unknown;
    } catch {
        throw new Error("INVALID_JSON");
    }
}

function record(value: unknown): Record<string, unknown> | null {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? value as Record<string, unknown>
        : null;
}

function safeRealFile(path: string): {file: string; dir: string} {
    if (!path || !existsSync(path)) {throw new Error(`HTML file not found: ${path}`);}
    const file = realpathSync(path);
    if (!statSync(file).isFile()) {throw new Error(`HTML path must be a file: ${path}`);}
    return {file, dir: realpathSync(dirname(file))};
}

function insideDirectory(path: string, directory: string): boolean {
    return path.startsWith(`${directory}${sep}`);
}

function token(): string {
    return randomBytes(24).toString("base64url");
}

function activeCount(boards: Map<string, HostedBoard>): number {
    let count = 0;
    for (const board of boards.values()) {if (board.state !== "done") {count += 1;}}
    return count;
}

function boardAuthorized(request: Request, board: HostedBoard): boolean {
    const urlToken = new URL(request.url).searchParams.get("token");
    return request.headers.get("x-parax-design-token") === board.token || urlToken === board.token;
}

export function createDesignDaemonRuntime(options: DesignDaemonRuntimeOptions): DesignDaemonRuntime {
    const boards = new Map<string, HostedBoard>();
    const now = options.now ?? Date.now;
    const maxBoards = options.maxBoards ?? 50;
    const bodyLimit = options.bodyLimitBytes ?? 64 * 1024;
    const idleMs = options.idleMs ?? 24 * 60 * 60 * 1000;
    const startedAt = now();
    let lastActivity = startedAt;
    let shutdownRequested = false;

    const touch = (): void => { lastActivity = now(); };
    const counts = (): {boards: number; activeBoards: number} => ({
        boards: boards.size,
        activeBoards: activeCount(boards),
    });

    async function publish(request: Request, origin: string): Promise<Response> {
        let body: Record<string, unknown>;
        try {
            const parsed = await readJsonBody(request, bodyLimit);
            const object = record(parsed);
            if (object === null) {return jsonError(400, "Expected a JSON object");}
            body = object;
        } catch (error) {
            return (error as Error).message === "PAYLOAD_TOO_LARGE"
                ? jsonError(413, "Request body exceeds the size limit")
                : jsonError(400, "Invalid JSON");
        }
        const html = typeof body.html === "string" ? body.html : "";
        let resolved: {file: string; dir: string};
        try { resolved = safeRealFile(html); } catch (error) {
            return jsonError(400, (error as Error).message);
        }
        const runId = typeof body.runId === "string" ? body.runId.trim() : "";
        const revision = body.revision;
        const labels = Array.isArray(body.labels)
            ? [...new Set(body.labels.filter((value): value is string => typeof value === "string" && value.length > 0))]
            : [];
        if (!runId) {return jsonError(400, "runId is required");}
        if (!Number.isInteger(revision) || (revision as number) < 1) {
            return jsonError(400, "revision must be a positive integer");
        }
        if (labels.length === 0) {return jsonError(400, "labels must contain at least one variant");}
        for (const board of boards.values()) {
            if (board.sourceDir === resolved.dir && board.state !== "done") {
                return Response.json({
                    error: "Source directory already has an active board",
                    existing: {id: board.id, revision: board.revision},
                }, {status: 409});
            }
        }
        if (activeCount(boards) >= maxBoards) {
            return jsonError(503, `Cannot publish: ${maxBoards} active boards already exist`);
        }
        const id = `b-${randomUUID()}`;
        const capabilityToken = typeof body.capabilityToken === "string" && body.capabilityToken.length >= 16
            ? body.capabilityToken
            : token();
        const publishedAt = now();
        const board: HostedBoard = {
            id,
            token: capabilityToken,
            runId,
            revision: revision as number,
            labels,
            sourceDir: resolved.dir,
            allowedDir: resolved.dir,
            htmlContent: readFileSync(resolved.file, "utf8"),
            state: "serving",
            title: typeof body.title === "string" ? body.title : undefined,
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

    async function feedback(board: HostedBoard, request: Request): Promise<Response> {
        let raw: unknown;
        try { raw = await readJsonBody(request, bodyLimit); } catch (error) {
            return (error as Error).message === "PAYLOAD_TOO_LARGE"
                ? jsonError(413, "Request body exceeds the size limit")
                : jsonError(400, "Invalid JSON");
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
            ...parsed,
            boardId: board.id,
            publishedAt: new Date(board.publishedAt).toISOString(),
        };
        try {
            if (parsed.action === "submit") {writeDesignFeedback(board.sourceDir, augmented);}
            else {writeDesignFeedbackPending(board.sourceDir, augmented);}
        } catch (error) {
            options.log?.(`feedback write failed board=${board.id}`);
            return jsonError(500, `Cannot write feedback: ${(error as Error).message}`);
        }
        board.state = parsed.action === "submit" ? "done" : "regenerating";
        board.lastTouched = now();
        touch();
        const action = parsed.action === "submit" ? "submitted" : parsed.action;
        options.log?.(`feedback board=${board.id} action=${action} revision=${board.revision}`);
        return Response.json({received: true, action, revision: board.revision});
    }

    async function reload(board: HostedBoard, request: Request): Promise<Response> {
        let body: Record<string, unknown>;
        try {
            const parsed = record(await readJsonBody(request, bodyLimit));
            if (parsed === null) {return jsonError(400, "Expected a JSON object");}
            body = parsed;
        } catch (error) {
            return (error as Error).message === "PAYLOAD_TOO_LARGE"
                ? jsonError(413, "Request body exceeds the size limit")
                : jsonError(400, "Invalid JSON");
        }
        if (body.revision !== board.revision) {return jsonError(409, "board revision is stale");}
        const html = typeof body.html === "string" ? body.html : "";
        let resolved: {file: string; dir: string};
        try { resolved = safeRealFile(html); } catch (error) {
            return jsonError(400, (error as Error).message);
        }
        if (!insideDirectory(resolved.file, board.allowedDir)) {
            return jsonError(403, `HTML path must stay within ${board.allowedDir}`);
        }
        board.htmlContent = readFileSync(resolved.file, "utf8");
        board.revision += 1;
        board.state = "serving";
        board.lastTouched = now();
        touch();
        options.log?.(`reloaded board ${board.id} revision=${board.revision}`);
        return Response.json({reloaded: true, revision: board.revision});
    }

    async function shutdown(request: Request): Promise<Response> {
        if (request.headers.get("x-parax-design-control") !== options.controlToken) {
            return jsonError(403, "invalid daemon control token");
        }
        let force = false;
        try {
            const body = record(await readJsonBody(request, bodyLimit));
            force = body?.force === true;
        } catch (error) {
            return (error as Error).message === "PAYLOAD_TOO_LARGE"
                ? jsonError(413, "Request body exceeds the size limit")
                : jsonError(400, "Invalid JSON");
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

    async function fetch(request: Request): Promise<Response> {
        if (!isLoopbackRequest(request)) {return jsonError(403, "loopback origin required");}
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
            return Response.json({boards: [...boards.values()].map((board) => ({
                id: board.id,
                runId: board.runId,
                revision: board.revision,
                state: board.state,
                title: board.title,
                publishedAt: new Date(board.publishedAt).toISOString(),
            }))});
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
            if (!board) {return jsonError(404, "board not found");}
            if (!boardAuthorized(request, board)) {return jsonError(403, "invalid board capability token");}
            const suffix = matched[2] ?? "";
            if (request.method === "GET" && suffix === "") {
                return new Response(null, {status: 301, headers: {Location: `/boards/${board.id}/?token=${encodeURIComponent(board.token)}`}});
            }
            if (request.method === "GET" && suffix === "/") {
                board.lastTouched = now();
                return new Response(board.htmlContent, {headers: {"Content-Type": "text/html; charset=utf-8"}});
            }
            if (request.method === "GET" && suffix === "/api/progress") {
                board.lastTouched = now();
                return Response.json({status: board.state, revision: board.revision});
            }
            if (request.method === "POST" && suffix === "/api/feedback") {return feedback(board, request);}
            if (request.method === "POST" && suffix === "/api/reload") {return reload(board, request);}
        }
        return new Response("Not found", {status: 404});
    }

    return {
        fetch,
        idleCheck(): boolean {
            if (shutdownRequested || now() - lastActivity < idleMs || activeCount(boards) > 0) {return false;}
            shutdownRequested = true;
            options.log?.("idle shutdown");
            options.onShutdown?.();
            return true;
        },
        counts,
    };
}

export interface StartedDesignDaemon {
    port: number;
    controlToken: string;
    stop(): void;
}

export function startDesignDaemon(options: {
    stateFile: string;
    runtimeVersion: string;
    port?: number;
    idleMs?: number;
    checkMs?: number;
    maxBoards?: number;
    bodyLimitBytes?: number;
    logPath?: string;
    onExit?: (code: number) => void;
}): StartedDesignDaemon {
    const controlToken = token();
    let server: ReturnType<typeof Bun.serve> | null = null;
    let interval: ReturnType<typeof setInterval> | null = null;
    let stopped = false;
    const logPath = options.logPath;
    const log = (message: string): void => {
        if (!logPath) {return;}
        try {
            mkdirSync(dirname(logPath), {recursive: true});
            if (existsSync(logPath) && statSync(logPath).size > 1_000_000) {
                renameSync(logPath, `${logPath}.1`);
            }
            appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`, "utf8");
        } catch {}
    };
    const stop = (code = 0): void => {
        if (stopped) {return;}
        stopped = true;
        if (interval) {clearInterval(interval);}
        try { server?.stop(); } catch {}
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
    return {port, controlToken, stop: () => stop(0)};
}
