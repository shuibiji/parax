import {randomBytes} from "node:crypto";
import {execFileSync} from "node:child_process";
import {
    chmodSync,
    closeSync,
    existsSync,
    mkdirSync,
    openSync,
    readFileSync,
    rmSync,
    unlinkSync,
    writeSync,
} from "node:fs";
import {dirname, join} from "node:path";

import {writeFileAtomic} from "./file-transaction.ts";

export const BROWSER_DAEMON_MARKER = "parax-browser-daemon";

export interface BrowserPaths {
    browserDir: string;
    profileDir: string;
    daemonFile: string;
    sessionFile: string;
    logFile: string;
    profileLockFile: string;
}

export interface BrowserDaemonState {
    version: 1;
    slug: string;
    pid: number;
    port: number;
    startedAt: string;
    runtimeVersion: string;
    commandMarker: string;
    controlToken: string;
}

export interface BrowserTabState {
    id: string;
    url: string;
    title: string;
    order: number;
}

export interface BrowserSessionState {
    version: 1;
    slug: string;
    activeTabId: string | null;
    ephemeralStorageLost: boolean;
    tabs: BrowserTabState[];
}

const SLUG = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const TAB_ID = /^tab-[1-9]\d*$/;
const SENSITIVE_QUERY_KEY = /auth|code|credential|key|password|secret|session|signature|token/i;

function validSlug(value: unknown): value is string {
    return typeof value === "string" && SLUG.test(value);
}

export function browserPaths(stateRoot: string, slug: string): BrowserPaths {
    if (!validSlug(slug)) {throw new Error("Invalid project slug");}
    const browserDir = join(stateRoot, "projects", slug, "browser");
    return {
        browserDir,
        profileDir: join(browserDir, "profile"),
        daemonFile: join(browserDir, "daemon.json"),
        sessionFile: join(browserDir, "session.json"),
        logFile: join(browserDir, "browser.log"),
        profileLockFile: join(browserDir, "profile.lock"),
    };
}

function privateWrite(path: string, value: unknown): void {
    const parent = dirname(path);
    mkdirSync(parent, {recursive: true, mode: 0o700});
    chmodSync(parent, 0o700);
    writeFileAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
    chmodSync(path, 0o600);
}

function object(value: unknown): Record<string, unknown> | null {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? value as Record<string, unknown>
        : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
    const actual = Object.keys(value).sort();
    return actual.length === expected.length
        && [...expected].sort().every((key, index) => actual[index] === key);
}

function positiveInt(value: unknown): value is number {
    return Number.isInteger(value) && (value as number) > 0;
}

function validIsoDate(value: unknown): value is string {
    if (typeof value !== "string") {return false;}
    try {
        return new Date(value).toISOString() === value;
    } catch {
        return false;
    }
}

function isDaemonState(value: unknown): value is BrowserDaemonState {
    const state = object(value);
    return state !== null
        && exactKeys(state, [
            "version", "slug", "pid", "port", "startedAt", "runtimeVersion",
            "commandMarker", "controlToken",
        ])
        && state.version === 1
        && validSlug(state.slug)
        && positiveInt(state.pid)
        && positiveInt(state.port)
        && state.port <= 65535
        && validIsoDate(state.startedAt)
        && typeof state.runtimeVersion === "string"
        && state.runtimeVersion.length > 0
        && state.commandMarker === BROWSER_DAEMON_MARKER
        && typeof state.controlToken === "string"
        && state.controlToken.length >= 16;
}

export function readBrowserState(path: string): BrowserDaemonState | null {
    try {
        const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
        return isDaemonState(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

export function writeBrowserState(path: string, state: BrowserDaemonState): void {
    if (!isDaemonState(state)) {throw new Error("Invalid browser daemon state");}
    privateWrite(path, state);
}

export function removeBrowserState(path: string): void {
    rmSync(path, {force: true});
}

function validSessionUrl(value: unknown): value is string {
    if (typeof value !== "string" || value.length === 0 || Buffer.byteLength(value) > 32_768) {return false;}
    if (value === "about:blank") {return true;}
    try {
        const url = new URL(value);
        if (!["http:", "https:", "file:"].includes(url.protocol) || url.username || url.password) {return false;}
        for (const [key, item] of url.searchParams) {
            if (SENSITIVE_QUERY_KEY.test(key) && item !== "[REDACTED]") {return false;}
        }
        const fragment = new URLSearchParams(url.hash.replace(/^#/, ""));
        for (const [key, item] of fragment) {
            if (SENSITIVE_QUERY_KEY.test(key) && item !== "[REDACTED]") {return false;}
        }
        return true;
    } catch {
        return false;
    }
}

function isSessionState(value: unknown): value is BrowserSessionState {
    const session = object(value);
    if (session === null
        || !exactKeys(session, ["version", "slug", "activeTabId", "ephemeralStorageLost", "tabs"])
        || session.version !== 1
        || !validSlug(session.slug)
        || !(session.activeTabId === null || typeof session.activeTabId === "string")
        || typeof session.ephemeralStorageLost !== "boolean"
        || !Array.isArray(session.tabs)
        || session.tabs.length > 100) {
        return false;
    }
    const ids = new Set<string>();
    for (let index = 0; index < session.tabs.length; index++) {
        const tab = object(session.tabs[index]);
        if (tab === null
            || !exactKeys(tab, ["id", "url", "title", "order"])
            || typeof tab.id !== "string"
            || !TAB_ID.test(tab.id)
            || ids.has(tab.id)
            || !validSessionUrl(tab.url)
            || typeof tab.title !== "string"
            || Buffer.byteLength(tab.title) > 4096
            || tab.order !== index) {
            return false;
        }
        ids.add(tab.id);
    }
    return session.activeTabId === null
        ? session.tabs.length === 0
        : ids.has(session.activeTabId);
}

export function readBrowserSession(path: string): BrowserSessionState | null {
    try {
        const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
        return isSessionState(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

export function writeBrowserSession(path: string, session: BrowserSessionState): void {
    if (!isSessionState(session)) {throw new Error("Invalid browser session state");}
    privateWrite(path, session);
}

export function isProcessAlive(pid: number): boolean {
    if (!positiveInt(pid)) {return false;}
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

function processCommand(pid: number): string {
    if (!isProcessAlive(pid)) {return "";}
    try {
        if (process.platform === "linux") {
            return readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ").trim();
        }
        if (process.platform === "darwin") {
            return execFileSync("ps", ["-p", String(pid), "-o", "command="], {
                encoding: "utf8",
                stdio: ["ignore", "pipe", "ignore"],
            }).trim();
        }
        if (process.platform === "win32") {
            return execFileSync("wmic", ["process", "where", `processid=${pid}`, "get", "commandline"], {
                encoding: "utf8",
                stdio: ["ignore", "pipe", "ignore"],
            }).trim();
        }
    } catch {}
    return "";
}

export function verifyBrowserProcessIdentity(pid: number, marker: string): boolean {
    return marker === BROWSER_DAEMON_MARKER && processCommand(pid).includes(BROWSER_DAEMON_MARKER);
}

export function removeStaleBrowserState(path: string): boolean {
    if (!existsSync(path)) {return false;}
    const state = readBrowserState(path);
    if (state && verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {return false;}
    removeBrowserState(path);
    return true;
}

export interface BrowserProfileLock {
    release(): void;
}

function lockOwner(path: string): {pid: number; token: string} | null {
    try {
        const [pidText, token = ""] = readFileSync(path, "utf8").trim().split(/\s+/, 2);
        const pid = Number.parseInt(pidText ?? "", 10);
        return positiveInt(pid) ? {pid, token} : null;
    } catch {
        return null;
    }
}

export function acquireBrowserProfileLock(path: string): BrowserProfileLock | null {
    const parent = dirname(path);
    mkdirSync(parent, {recursive: true, mode: 0o700});
    chmodSync(parent, 0o700);
    for (let attempt = 0; attempt < 3; attempt++) {
        const token = randomBytes(18).toString("base64url");
        const expected = `${process.pid} ${token}\n`;
        try {
            const fd = openSync(path, "wx", 0o600);
            try {
                writeSync(fd, expected);
            } finally {
                closeSync(fd);
            }
            let released = false;
            return {
                release(): void {
                    if (released) {return;}
                    released = true;
                    try {
                        if (readFileSync(path, "utf8") === expected) {unlinkSync(path);}
                    } catch {}
                },
            };
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") {throw error;}
            const owner = lockOwner(path);
            if (owner && isProcessAlive(owner.pid)) {return null;}
            try {
                unlinkSync(path);
            } catch {
                return null;
            }
        }
    }
    return null;
}
