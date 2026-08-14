import {randomUUID} from "node:crypto";
import {
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {dirname, join} from "node:path";

const LOCK_RETRY_MS = 25;
const LOCK_TIMEOUT_MS = 5_000;
const LOCK_OWNER_GRACE_MS = 1_000;

interface LockOwner {
    pid: number;
    token: string;
    createdAt: number;
}

function readLockOwner(lockDir: string): LockOwner | null {
    try {
        const value = JSON.parse(readFileSync(join(lockDir, "owner.json"), "utf8")) as unknown;
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
            return null;
        }
        const owner = value as Partial<LockOwner>;
        return Number.isInteger(owner.pid) && owner.pid! > 0
            && typeof owner.token === "string" && owner.token.length > 0
            && typeof owner.createdAt === "number" && Number.isFinite(owner.createdAt)
            ? owner as LockOwner
            : null;
    } catch {
        return null;
    }
}

function processIsAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

function invalidOwnerIsOld(lockDir: string): boolean {
    try {
        return Date.now() - statSync(lockDir).mtimeMs >= LOCK_OWNER_GRACE_MS;
    } catch {
        return false;
    }
}

function reclaimStaleLock(lockDir: string): void {
    const observed = readLockOwner(lockDir);
    if (observed ? processIsAlive(observed.pid) : !invalidOwnerIsOld(lockDir)) {
        return;
    }

    const reclaimDir = join(lockDir, "reclaim");
    try {
        mkdirSync(reclaimDir);
    } catch {
        return;
    }

    const current = readLockOwner(lockDir);
    if (current && processIsAlive(current.pid)) {
        rmSync(reclaimDir, {recursive: true, force: true});
        return;
    }
    rmSync(lockDir, {recursive: true, force: true});
}

/** Serialize one complete read/modify/write transaction for a filesystem record. */
export function withFileLock<T>(target: string, label: string, action: () => T): T {
    const lockDir = `${target}.lock`;
    const token = `${process.pid}-${randomUUID()}`;
    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    mkdirSync(dirname(target), {recursive: true});

    while (true) {
        try {
            mkdirSync(lockDir);
            const owner: LockOwner = {pid: process.pid, token, createdAt: Date.now()};
            try {
                writeFileSync(join(lockDir, "owner.json"), `${JSON.stringify(owner)}\n`, "utf8");
            } catch (error) {
                rmSync(lockDir, {recursive: true, force: true});
                throw error;
            }
            break;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
                throw error;
            }
            reclaimStaleLock(lockDir);
            if (Date.now() >= deadline) {
                throw new Error(`${label}: timed out waiting for lock ${lockDir}`);
            }
            Bun.sleepSync(LOCK_RETRY_MS);
        }
    }

    try {
        return action();
    } finally {
        if (readLockOwner(lockDir)?.token === token) {
            rmSync(lockDir, {recursive: true, force: true});
        }
    }
}

/** Replace a file atomically without a fixed temporary path shared by other writers. */
export function writeFileAtomic(target: string, content: string): void {
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
        mkdirSync(dirname(target), {recursive: true});
        writeFileSync(temp, content, "utf8");
        renameSync(temp, target);
    } catch (error) {
        rmSync(temp, {force: true});
        throw error;
    }
}
