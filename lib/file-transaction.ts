/**
 * @fileoverview 提供跨进程目录锁和原子文件替换
 */

import {randomUUID} from "node:crypto";
import {
    chmodSync,
    closeSync,
    fsyncSync,
    mkdirSync,
    openSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
    writeSync,
} from "node:fs";
import {dirname, join} from "node:path";

// 目录锁的重试间隔
const LOCK_RETRY_MS = 25;

// 目录锁的等待上限
const LOCK_TIMEOUT_MS = 5_000;

// 当前进程已持有的同步事务锁
const ACTIVE_LOCKS = new Set<string>();

// 无有效所有者锁的回收宽限时间
const LOCK_OWNER_GRACE_MS = 1_000;

/**
 * 目录锁的所有者记录
 */
interface LockOwner {
    pid: number;
    token: string;
    createdAt: number;
}

/**
 * 读取目录锁的所有者记录
 * @param lockDir 锁目录
 * @returns 有效所有者或空值
 */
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

/**
 * 检查进程是否存活
 * @param pid 进程编号
 * @returns 进程是否存活
 */
function processIsAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

/**
 * 检查无效所有者锁是否超过回收宽限时间
 * @param lockDir 锁目录
 * @returns 锁是否足够旧
 */
function invalidOwnerIsOld(lockDir: string): boolean {
    try {
        return Date.now() - statSync(lockDir).mtimeMs >= LOCK_OWNER_GRACE_MS;
    } catch {
        return false;
    }
}

/**
 * 回收没有存活所有者的目录锁
 * @param lockDir 锁目录
 */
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

/**
 * 尝试创建并登记目录锁
 * @param lockDir 锁目录
 * @param token 本次获取使用的所有者令牌
 * @returns 是否成功获取锁
 */
function tryAcquireFileLock(lockDir: string, token: string): boolean {
    try {
        mkdirSync(lockDir);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
            throw error;
        }
        reclaimStaleLock(lockDir);
        return false;
    }

    const owner: LockOwner = {pid: process.pid, token, createdAt: Date.now()};
    try {
        writeFileSync(join(lockDir, "owner.json"), `${JSON.stringify(owner)}\n`, "utf8");
        return true;
    } catch (error) {
        rmSync(lockDir, {recursive: true, force: true});
        throw error;
    }
}

/**
 * 仅在所有者未变化时释放目录锁
 * @param lockDir 锁目录
 * @param token 当前持有者令牌
 */
function releaseFileLock(lockDir: string, token: string): void {
    if (readLockOwner(lockDir)?.token === token) {
        rmSync(lockDir, {recursive: true, force: true});
    }
}

/**
 * 使用目录锁串行执行文件读改写事务
 * @param target 事务目标文件
 * @param label 超时错误标签
 * @param action 锁内执行的操作
 * @returns 操作返回值
 */
export function withFileLock<T>(target: string, label: string, action: () => T): T {
    const lockDir = `${target}.lock`;
    if (ACTIVE_LOCKS.has(lockDir)) {
        return action();
    }
    const token = `${process.pid}-${randomUUID()}`;
    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    mkdirSync(dirname(target), {recursive: true});

    while (!tryAcquireFileLock(lockDir, token)) {
        if (Date.now() >= deadline) {
            throw new Error(`${label}: timed out waiting for lock ${lockDir}`);
        }
        Bun.sleepSync(LOCK_RETRY_MS);
    }

    ACTIVE_LOCKS.add(lockDir);
    try {
        return action();
    } finally {
        ACTIVE_LOCKS.delete(lockDir);
        releaseFileLock(lockDir, token);
    }
}

/**
 * 使用目录锁串行执行异步文件事务
 * @param target 事务目标文件
 * @param label 超时错误标签
 * @param action 锁内执行的异步操作
 * @param timeoutMs 等待锁的最长毫秒数
 * @returns 操作完成后的返回值
 */
export async function withFileLockAsync<T>(
    target: string,
    label: string,
    action: () => Promise<T>,
    timeoutMs = LOCK_TIMEOUT_MS,
): Promise<T> {
    const lockDir = `${target}.lock`;
    const token = `${process.pid}-${randomUUID()}`;
    const deadline = Date.now() + timeoutMs;
    mkdirSync(dirname(target), {recursive: true});

    while (!tryAcquireFileLock(lockDir, token)) {
        if (Date.now() >= deadline) {
            throw new Error(`${label}: timed out waiting for lock ${lockDir}`);
        }
        await Bun.sleep(LOCK_RETRY_MS);
    }

    try {
        return await action();
    } finally {
        releaseFileLock(lockDir, token);
    }
}

/**
 * 使用唯一临时路径原子替换目标文件
 * @param target 目标文件路径
 * @param content 文件内容
 * @param mode 需要保留的文件权限
 */
export function writeFileAtomic(target: string, content: string, mode?: number): void {
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
        mkdirSync(dirname(target), {recursive: true});
        writeFileSync(temp, content, "utf8");
        if (mode !== undefined) {
            chmodSync(temp, mode);
        }
        renameSync(temp, target);
    } catch (error) {
        rmSync(temp, {force: true});
        throw error;
    }
}

/**
 * 可测试的持久化原子写入阶段回调
 */
export interface DurableAtomicWriteLifecycle {
    afterPartialWrite?: () => void;
    beforeRename?: () => void;
    afterRename?: () => void;
}

/**
 * 持久化写入完整临时文件后原子替换目标文件
 * @param target 目标文件路径
 * @param content 文件内容
 * @param mode 需要保留的文件权限
 * @param lifecycle 可选写入阶段回调
 */
export function writeFileAtomicDurable(
    target: string,
    content: string,
    mode?: number,
    lifecycle: DurableAtomicWriteLifecycle = {},
): void {
    const parent = dirname(target);
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    let descriptor: number | null = null;
    try {
        mkdirSync(parent, {recursive: true});
        descriptor = openSync(temp, "wx", mode);
        const bytes = Buffer.from(content, "utf8");
        if (lifecycle.afterPartialWrite && bytes.length > 1) {
            const splitAt = Math.floor(bytes.length / 2);
            writeSync(descriptor, bytes.subarray(0, splitAt));
            lifecycle.afterPartialWrite();
            writeSync(descriptor, bytes.subarray(splitAt));
        } else {
            writeSync(descriptor, bytes);
            lifecycle.afterPartialWrite?.();
        }
        if (mode !== undefined) {
            chmodSync(temp, mode);
        }
        fsyncSync(descriptor);
        closeSync(descriptor);
        descriptor = null;
        lifecycle.beforeRename?.();
        renameSync(temp, target);
        lifecycle.afterRename?.();
        if (process.platform !== "win32") {
            const directoryDescriptor = openSync(parent, "r");
            try {
                fsyncSync(directoryDescriptor);
            } finally {
                closeSync(directoryDescriptor);
            }
        }
    } catch (error) {
        if (descriptor !== null) {
            closeSync(descriptor);
        }
        rmSync(temp, {force: true});
        throw error;
    }
}
