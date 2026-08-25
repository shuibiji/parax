import {spawn, type ChildProcess} from "node:child_process";
import {closeSync, mkdirSync, openSync, readFileSync, writeFileSync} from "node:fs";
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

const POLL_MS = 50;
const START_TIMEOUT_MS = 10_000;
const STOP_TIMEOUT_MS = 15_000;
const sleep = (ms: number): Promise<void> => Bun.sleep(ms);

type BrowserHealth = {
    ok: true;
    runtimeVersion: string;
    active: boolean;
    stopping: boolean;
};

function isHealth(value: unknown): value is BrowserHealth {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {return false;}
    const health = value as Record<string, unknown>;
    return health.ok === true
        && typeof health.runtimeVersion === "string"
        && typeof health.active === "boolean"
        && typeof health.stopping === "boolean";
}

async function health(state: BrowserDaemonState): Promise<BrowserHealth | null> {
    try {
        const response = await fetch(`http://127.0.0.1:${state.port}/health`, {
            signal: AbortSignal.timeout(1000),
        });
        if (!response.ok) {return null;}
        const value = await response.json() as unknown;
        return isHealth(value) ? value : null;
    } catch {
        return null;
    }
}

async function waitForState(path: string): Promise<BrowserDaemonState> {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
        const state = readBrowserState(path);
        if (state
            && verifyBrowserProcessIdentity(state.pid, state.commandMarker)
            && await health(state)) {
            return state;
        }
        await sleep(POLL_MS);
    }
    throw new Error("Timed out waiting for browser daemon");
}

export async function browserDaemonStatus(options: {
    stateRoot: string;
    slug: string;
    runtimeVersion: string;
}): Promise<Record<string, unknown>> {
    const paths = browserPaths(options.stateRoot, options.slug);
    const state = readBrowserState(paths.daemonFile);
    if (!state) {return {ok: true, running: false, slug: options.slug};}
    const status = await health(state);
    if (!status || !verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
        removeBrowserState(paths.daemonFile);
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

export interface EnsureBrowserDaemonOptions {
    stateRoot: string;
    slug: string;
    runtimeVersion: string;
    runtimeRoot: string;
    daemonEnv?: Record<string, string>;
}

async function matchingDaemon(
    state: BrowserDaemonState | null,
    runtimeVersion: string,
): Promise<BrowserDaemonState | null> {
    if (!state || !verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {return null;}
    const status = await health(state);
    if (!status) {return null;}
    if (status.runtimeVersion !== runtimeVersion) {
        throw new Error(`Browser daemon version ${status.runtimeVersion} does not match ${runtimeVersion}`);
    }
    if (status.stopping) {return null;}
    return state;
}

function terminateChild(child: ChildProcess): void {
    const pid = child.pid;
    if (!pid) {return;}
    try {
        if (process.platform === "win32") {
            child.kill("SIGKILL");
        } else {
            process.kill(-pid, "SIGTERM");
        }
    } catch {
        try { child.kill("SIGTERM"); } catch {}
    }
}

export async function ensureBrowserDaemon(options: EnsureBrowserDaemonOptions): Promise<BrowserDaemonState> {
    const paths = browserPaths(options.stateRoot, options.slug);
    removeStaleBrowserState(paths.daemonFile);
    const existing = readBrowserState(paths.daemonFile);
    const matched = await matchingDaemon(existing, options.runtimeVersion);
    if (matched) {return matched;}
    if (existing) {removeBrowserState(paths.daemonFile);}

    const startupLock = `${paths.daemonFile}.startup.lock`;
    const lock = acquireBrowserProfileLock(startupLock);
    if (!lock) {return waitForState(paths.daemonFile);}

    let child: ChildProcess | null = null;
    try {
        const fresh = readBrowserState(paths.daemonFile);
        const freshMatch = await matchingDaemon(fresh, options.runtimeVersion);
        if (freshMatch) {return freshMatch;}
        if (fresh) {removeBrowserState(paths.daemonFile);}

        mkdirSync(paths.browserDir, {recursive: true, mode: 0o700});
        const startupLog = join(paths.browserDir, "startup.log");
        writeFileSync(startupLog, "", {mode: 0o600});
        const fd = openSync(startupLog, "a");
        try {
            child = spawn(process.execPath, [
                join(options.runtimeRoot, "bin", "parax-browser.ts"),
                "daemon-run",
                "--marker",
                "parax-browser-daemon",
            ], {
                cwd: options.runtimeRoot,
                detached: true,
                stdio: ["ignore", fd, fd],
                env: {
                    ...process.env,
                    PARAX_STATE_ROOT: options.stateRoot,
                    PARAX_PROJECT_SLUG: options.slug,
                    ...(options.daemonEnv ?? {}),
                },
            });
            child.unref();
        } finally {
            closeSync(fd);
        }

        try {
            return await waitForState(paths.daemonFile);
        } catch (error) {
            if (child) {terminateChild(child);}
            let details = "";
            try {
                details = readFileSync(startupLog, "utf8").slice(-2000);
            } catch {}
            throw new Error(`${(error as Error).message}${details ? `\n${details}` : ""}`);
        }
    } finally {
        lock.release();
    }
}

async function call(state: BrowserDaemonState, path: string, requestBody: unknown): Promise<Record<string, unknown>> {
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
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {throw new Error();}
        value = parsed as Record<string, unknown>;
    } catch {
        throw new Error(`Browser daemon returned invalid JSON with HTTP ${response.status}`);
    }
    if (!response.ok) {
        throw new Error(typeof value.error === "string" ? value.error : `Browser daemon HTTP ${response.status}`);
    }
    return value;
}

export async function sendBrowserCommand(
    state: BrowserDaemonState,
    request: BrowserRequest,
): Promise<unknown> {
    return (await call(state, "/command", request)).result;
}

function signalBrowserDaemon(state: BrowserDaemonState, signal: NodeJS.Signals): void {
    if (state.pid === process.pid || !verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {return;}
    try {
        if (process.platform === "win32") {process.kill(state.pid, signal);}
        else {process.kill(-state.pid, signal);}
    } catch {
        try { process.kill(state.pid, signal); } catch {}
    }
}

export async function stopBrowserDaemon(state: BrowserDaemonState, force = false): Promise<void> {
    if (!isProcessAlive(state.pid)) {return;}
    if (state.pid === process.pid
        || !verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
        throw new Error("Browser daemon process identity could not be verified");
    }
    try {
        await call(state, "/stop", {force});
    } catch (error) {
        if (!force) {throw error;}
        signalBrowserDaemon(state, "SIGTERM");
    }
    const deadline = Date.now() + STOP_TIMEOUT_MS;
    let unhealthySince: number | null = null;
    let signaled = false;
    while (Date.now() < deadline) {
        const running = await health(state);
        const processStopped = state.pid === process.pid || !isProcessAlive(state.pid);
        if (!running && processStopped) {return;}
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
            if (!isProcessAlive(state.pid)) {return;}
            await sleep(POLL_MS);
        }
    }
    throw new Error("Timed out waiting for browser daemon to stop");
}
