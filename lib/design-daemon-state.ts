import {randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {
    closeSync,
    existsSync,
    mkdirSync,
    openSync,
    readFileSync,
    renameSync,
    rmSync,
    unlinkSync,
    writeFileSync,
    writeSync,
} from "node:fs";
import {dirname, join} from "node:path";

export const DESIGN_DAEMON_MARKER = "parax-design-daemon";

export interface DesignDaemonState {
    version: 1;
    pid: number;
    port: number;
    startedAt: string;
    runtimeVersion: string;
    commandMarker: string;
    controlToken: string;
}

function safeSlug(value: string): string {
    const cleaned = value
        .trim()
        .replace(/[^a-zA-Z0-9._-]/g, "")
        .replace(/^-+|-+$/g, "");
    return cleaned && !/^\.+$/.test(cleaned) ? cleaned : "unknown";
}

export function designDaemonPaths(stateRoot: string, slug: string): {
    projectDir: string;
    stateFile: string;
    lockFile: string;
} {
    const projectDir = join(stateRoot, "projects", safeSlug(slug));
    return {
        projectDir,
        stateFile: join(projectDir, "design-daemon.json"),
        lockFile: join(projectDir, "design-daemon.lock"),
    };
}

function isState(value: unknown): value is DesignDaemonState {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {return false;}
    const state = value as Partial<DesignDaemonState>;
    return state.version === 1
        && Number.isInteger(state.pid) && state.pid! > 0
        && Number.isInteger(state.port) && state.port! > 0 && state.port! <= 65535
        && typeof state.startedAt === "string" && state.startedAt.length > 0
        && typeof state.runtimeVersion === "string" && state.runtimeVersion.length > 0
        && state.commandMarker === DESIGN_DAEMON_MARKER
        && typeof state.controlToken === "string" && state.controlToken.length >= 16;
}

export function readDesignDaemonState(stateFile: string): DesignDaemonState | null {
    try {
        const parsed = JSON.parse(readFileSync(stateFile, "utf8")) as unknown;
        return isState(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

export function writeDesignDaemonState(stateFile: string, state: DesignDaemonState): void {
    if (!isState(state)) {throw new Error("invalid design daemon state");}
    const temp = `${stateFile}.${process.pid}.${randomUUID()}.tmp`;
    try {
        mkdirSync(dirname(stateFile), {recursive: true});
        writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, {encoding: "utf8", mode: 0o600});
        renameSync(temp, stateFile);
    } catch (error) {
        rmSync(temp, {force: true});
        throw error;
    }
}

export function removeDesignDaemonState(stateFile: string): void {
    try { unlinkSync(stateFile); } catch {}
}

export function isProcessAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) {return false;}
    if (process.platform === "linux") {
        try {
            const state = readFileSync(`/proc/${pid}/stat`, "utf8").match(/^.*\)\s+([A-Z])/s)?.[1];
            if (state === "Z" || state === "X") {return false;}
        } catch {}
    }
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
    } catch {}
    return "";
}

export function verifyDesignDaemonIdentity(pid: number, marker: string): boolean {
    return marker.length > 0 && processCommand(pid).includes(marker);
}

export interface DesignDaemonLock {
    release(): void;
}

function lockOwner(lockFile: string): number | null {
    try {
        const pid = Number.parseInt(readFileSync(lockFile, "utf8").trim(), 10);
        return Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch {
        return null;
    }
}

export function acquireDesignDaemonLock(lockFile: string): DesignDaemonLock | null {
    try {
        mkdirSync(dirname(lockFile), {recursive: true});
        const fd = openSync(lockFile, "wx", 0o600);
        try {
            writeSync(fd, `${process.pid}\n`);
        } finally {
            closeSync(fd);
        }
        let released = false;
        return {
            release(): void {
                if (released) {return;}
                released = true;
                try { unlinkSync(lockFile); } catch {}
            },
        };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {throw error;}
        const owner = lockOwner(lockFile);
        if (owner !== null && isProcessAlive(owner)) {return null;}
        try { unlinkSync(lockFile); } catch { return null; }
        return acquireDesignDaemonLock(lockFile);
    }
}

export function staleDesignDaemonState(stateFile: string): boolean {
    if (!existsSync(stateFile)) {return false;}
    const state = readDesignDaemonState(stateFile);
    return state === null || !isProcessAlive(state.pid);
}
