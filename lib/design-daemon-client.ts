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

const START_TIMEOUT_MS = 8_000;
const POLL_MS = 50;

export interface EnsuredDesignDaemon {
    port: number;
    pid: number;
    runtimeVersion: string;
    controlToken: string;
    stateFile: string;
    spawned: boolean;
}

export interface PublishedDesignBoard {
    id: string;
    url: string;
    token: string;
    revision: number;
    sourceDir: string;
    runId: string;
}

interface Health {
    ok: true;
    runtimeVersion: string;
    boards: number;
    activeBoards: number;
    uptime: number;
}

function sleep(milliseconds: number): Promise<void> {
    return Bun.sleep(milliseconds);
}

async function health(port: number, timeout = 1000): Promise<Health | null> {
    try {
        const response = await fetch(`http://127.0.0.1:${port}/health`, {
            signal: AbortSignal.timeout(timeout),
        });
        if (!response.ok) {return null;}
        const body = await response.json() as Partial<Health>;
        return body.ok === true
            && typeof body.runtimeVersion === "string"
            && typeof body.activeBoards === "number"
            ? body as Health
            : null;
    } catch {
        return null;
    }
}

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

async function waitForDaemon(stateFile: string, timeoutMs = START_TIMEOUT_MS): Promise<DesignDaemonState> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const state = readDesignDaemonState(stateFile);
        if (state && await health(state.port)) {return state;}
        await sleep(POLL_MS);
    }
    throw new Error(`timed out waiting for design daemon state ${stateFile}`);
}

async function waitForExit(pid: number, timeoutMs = 2_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (!isProcessAlive(pid)) {return true;}
        await sleep(POLL_MS);
    }
    return !isProcessAlive(pid);
}

async function signalVerifiedDaemon(state: DesignDaemonState): Promise<void> {
    if (!isProcessAlive(state.pid)) {return;}
    if (!verifyDesignDaemonIdentity(state.pid, state.commandMarker)) {return;}
    try { process.kill(state.pid, "SIGTERM"); } catch { return; }
    if (await waitForExit(state.pid)) {return;}
    if (verifyDesignDaemonIdentity(state.pid, state.commandMarker)) {
        try { process.kill(state.pid, "SIGKILL"); } catch {}
        await waitForExit(state.pid);
    }
}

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
        const child = spawn("bun", [
            join(options.runtimeRoot, "bin", "parax-design.ts"),
            "daemon-run",
            "--state-file",
            paths.stateFile,
            "--runtime-version",
            options.runtimeVersion,
            "--marker",
            DESIGN_DAEMON_MARKER,
        ], {
            detached: true,
            stdio: ["ignore", logFd, logFd],
            env: {
                ...process.env,
                PARAX_STATE_ROOT: options.stateRoot,
                PARAX_DESIGN_DAEMON_LOG: join(options.stateRoot, "design-daemon.log"),
                ...(options.daemonEnv ?? {}),
            },
        });
        child.unref();
        closeSync(logFd);
        try {
            const state = await waitForDaemon(paths.stateFile);
            return {...daemonFromState(state, true), stateFile: paths.stateFile};
        } catch (error) {
            let details = "";
            try { details = readFileSync(startupLog, "utf8").slice(-2_000); } catch {}
            throw new Error(`${(error as Error).message}\nStartup log:\n${details || "(empty)"}`);
        }
    } finally {
        lock.release();
    }
}

function boardEndpoint(daemon: EnsuredDesignDaemon, board: PublishedDesignBoard, path: string): string {
    return `http://127.0.0.1:${daemon.port}/boards/${board.id}/${path}`;
}

async function checkedJson(response: Response, label: string): Promise<Record<string, unknown>> {
    const text = await response.text();
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(text) as Record<string, unknown>; } catch {}
    if (!response.ok) {
        throw new Error(`${label} failed with HTTP ${response.status}: ${String(body.error ?? text)}`);
    }
    return body;
}

export async function publishDesignBoard(options: {
    daemon: EnsuredDesignDaemon;
    html: string;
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
            runId: options.runId,
            revision: options.revision,
            labels: options.labels,
            title: options.title,
            capabilityToken: options.capabilityToken,
        }),
    });
    const body = await checkedJson(response, "publish design board");
    return {
        id: String(body.id),
        url: String(body.url),
        token: String(body.token),
        revision: Number(body.revision),
        sourceDir: String(body.sourceDir),
        runId: options.runId,
    };
}

export async function postDesignFeedback(options: {
    daemon: EnsuredDesignDaemon;
    board: PublishedDesignBoard;
    feedback: DesignFeedback;
}): Promise<{received: true; action: string; revision: number}> {
    const response = await fetch(boardEndpoint(options.daemon, options.board, "api/feedback"), {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "x-parax-design-token": options.board.token,
        },
        body: JSON.stringify(options.feedback),
    });
    return await checkedJson(response, "design feedback") as unknown as {
        received: true;
        action: string;
        revision: number;
    };
}

export async function reloadDesignBoard(options: {
    daemon: EnsuredDesignDaemon;
    board: PublishedDesignBoard;
    html: string;
    revision: number;
}): Promise<{reloaded: true; revision: number}> {
    const response = await fetch(boardEndpoint(options.daemon, options.board, "api/reload"), {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "x-parax-design-token": options.board.token,
        },
        body: JSON.stringify({html: options.html, revision: options.revision}),
    });
    return await checkedJson(response, "reload design board") as unknown as {
        reloaded: true;
        revision: number;
    };
}

export async function designDaemonStatus(daemon: EnsuredDesignDaemon): Promise<Health> {
    const result = await health(daemon.port);
    if (result === null) {throw new Error("design daemon is not responding");}
    return result;
}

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
    if (state.pid === process.pid
        || !verifyDesignDaemonIdentity(state.pid, state.commandMarker)) {
        throw new Error("design daemon process identity could not be verified");
    }
    const response = await requestShutdown(state, options.force === true);
    if (response && !response.ok) {
        const text = await response.text();
        throw new Error(`stop design daemon failed with HTTP ${response.status}: ${text}`);
    }
    if (!await waitForExit(state.pid)) {await signalVerifiedDaemon(state);}
    if (isProcessAlive(state.pid)) {
        throw new Error("timed out waiting for design daemon to stop");
    }
    removeDesignDaemonState(options.daemon.stateFile);
}
