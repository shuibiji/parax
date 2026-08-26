/**
 * @fileoverview 管理浏览器守护进程状态路径和独占锁
 */

import {execFileSync} from "node:child_process";
import {randomBytes} from "node:crypto";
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
import {basename, dirname, isAbsolute, join, resolve} from "node:path";

import {writeFileAtomic} from "./file-transaction.ts";

// 浏览器守护进程命令行身份标记
export const BROWSER_DAEMON_MARKER = "parax-browser-daemon";

/**
 * 项目浏览器运行时路径
 */
export interface BrowserPaths {
    browserDir: string;
    profileDir: string;
    daemonFile: string;
    logFile: string;
    consoleLog: string;
    networkLog: string;
    dialogLog: string;
    auditLog: string;
    profileLockFile: string;
}

/**
 * 浏览器守护进程持久状态
 */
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

// 项目标识允许的字符和长度
const SLUG = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

/**
 * 检查项目标识是否合法
 * @param value 待检查值
 * @returns 是否为合法项目标识
 */
function validSlug(value: unknown): value is string {
    return typeof value === "string" && SLUG.test(value);
}

/**
 * 解析浏览器共享 Profile 目录
 * @param stateRoot ParaX 状态根目录
 * @param explicit 显式 Profile 路径
 * @param env 环境变量
 * @returns 绝对 Profile 路径
 */
export function resolveBrowserProfileDir(
    stateRoot: string,
    explicit?: string,
    env: Readonly<Record<string, string | undefined>> = process.env,
): string {
    const selected = explicit?.trim() || env.PARAX_CHROMIUM_PROFILE?.trim();
    if (selected) {
        if (!isAbsolute(selected)) {
            throw new Error("Browser Profile path must be absolute");
        }
        return resolve(selected);
    }
    return join(resolve(stateRoot), "chromium-profile");
}

/**
 * 构建项目浏览器运行时路径
 * @param stateRoot ParaX 状态根目录
 * @param slug 项目标识
 * @param profileDir 可选 Profile 路径
 * @returns 浏览器运行时路径
 */
export function browserPaths(stateRoot: string, slug: string, profileDir?: string): BrowserPaths {
    if (!validSlug(slug)) {
        throw new Error("Invalid project slug");
    }
    const browserDir = join(stateRoot, "projects", slug, "browser");
    const resolvedProfile = resolveBrowserProfileDir(stateRoot, profileDir);
    return {
        browserDir,
        profileDir: resolvedProfile,
        daemonFile: join(browserDir, "daemon.json"),
        logFile: join(browserDir, "browser.log"),
        consoleLog: join(browserDir, "console.jsonl"),
        networkLog: join(browserDir, "network.jsonl"),
        dialogLog: join(browserDir, "dialog.jsonl"),
        auditLog: join(browserDir, "audit.jsonl"),
        profileLockFile: join(resolvedProfile, ".parax-profile.lock"),
    };
}

/**
 * 清理受管 Profile 遗留的 Chromium 单例锁
 * @param profileDir Profile 目录
 */
export function cleanBrowserSingletonLocks(profileDir: string): void {
    if (!isAbsolute(profileDir)) {
        return;
    }
    const resolvedProfile = resolve(profileDir);
    const configured = process.env.PARAX_CHROMIUM_PROFILE;
    const configuredProfile = configured && isAbsolute(configured) ? resolve(configured) : null;
    if (basename(resolvedProfile) !== "chromium-profile" && resolvedProfile !== configuredProfile) {
        return;
    }
    for (const name of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
        rmSync(join(resolvedProfile, name), {force: true});
    }
}

/**
 * 以私有权限写入 JSON 状态
 * @param path 状态文件路径
 * @param value 状态值
 */
function privateWrite(path: string, value: unknown): void {
    const parent = dirname(path);
    mkdirSync(parent, {recursive: true, mode: 0o700});
    chmodSync(parent, 0o700);
    writeFileAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
    chmodSync(path, 0o600);
}

/**
 * 将值收窄为普通对象
 * @param value 待检查值
 * @returns 普通对象或空值
 */
function object(value: unknown): Record<string, unknown> | null {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? value as Record<string, unknown>
        : null;
}

/**
 * 检查对象是否只包含指定字段
 * @param value 待检查对象
 * @param expected 预期字段名
 * @returns 字段集合是否完全一致
 */
function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
    const actual = Object.keys(value).sort();
    return actual.length === expected.length
        && [...expected].sort().every((key, index) => actual[index] === key);
}

/**
 * 检查值是否为正整数
 * @param value 待检查值
 * @returns 是否为正整数
 */
function positiveInt(value: unknown): value is number {
    return Number.isInteger(value) && (value as number) > 0;
}

/**
 * 检查值是否为规范的 ISO 日期
 * @param value 待检查值
 * @returns 是否为规范日期字符串
 */
function validIsoDate(value: unknown): value is string {
    if (typeof value !== "string") {
        return false;
    }
    try {
        return new Date(value).toISOString() === value;
    } catch {
        return false;
    }
}

/**
 * 校验浏览器守护进程状态
 * @param value 待检查值
 * @returns 是否为有效状态
 */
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

/**
 * 读取浏览器守护进程状态
 * @param path 状态文件路径
 * @returns 有效状态或空值
 */
export function readBrowserState(path: string): BrowserDaemonState | null {
    try {
        const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
        return isDaemonState(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

/**
 * 写入浏览器守护进程状态
 * @param path 状态文件路径
 * @param state 守护进程状态
 */
export function writeBrowserState(path: string, state: BrowserDaemonState): void {
    if (!isDaemonState(state)) {
        throw new Error("Invalid browser daemon state");
    }
    privateWrite(path, state);
}

/**
 * 删除浏览器守护进程状态
 * @param path 状态文件路径
 */
export function removeBrowserState(path: string): void {
    rmSync(path, {force: true});
}

/**
 * 检查进程是否仍存活
 * @param pid 进程编号
 * @returns 进程是否存活
 */
export function isProcessAlive(pid: number): boolean {
    if (!positiveInt(pid)) {
        return false;
    }
    if (process.platform === "linux") {
        try {
            const state = readFileSync(`/proc/${pid}/stat`, "utf8").match(/^.*\)\s+([A-Z])/s)?.[1];
            if (state === "Z" || state === "X") {
                return false;
            }
        } catch {
            // 无法读取 proc 时继续使用信号探测
        }
    }
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

/**
 * 读取进程命令行
 * @param pid 进程编号
 * @returns 进程命令行或空值
 */
function processCommand(pid: number): string {
    if (!isProcessAlive(pid)) {
        return "";
    }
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
    } catch {
        // 进程命令行不可读时按身份不明处理
    }
    return "";
}

/**
 * 核对浏览器守护进程身份
 * @param pid 进程编号
 * @param marker 命令行身份标记
 * @returns 进程身份是否匹配
 */
export function verifyBrowserProcessIdentity(pid: number, marker: string): boolean {
    return marker === BROWSER_DAEMON_MARKER && processCommand(pid).includes(BROWSER_DAEMON_MARKER);
}

/**
 * 删除无效或过期的浏览器状态
 * @param path 状态文件路径
 * @returns 是否删除了状态
 */
export function removeStaleBrowserState(path: string): boolean {
    if (!existsSync(path)) {
        return false;
    }
    const state = readBrowserState(path);
    if (state && verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
        return false;
    }
    removeBrowserState(path);
    return true;
}

/**
 * 浏览器 Profile 独占锁
 */
export interface BrowserProfileLock {
    release(): void;
}

/**
 * 读取锁文件记录的进程和令牌
 * @param path 锁文件路径
 * @returns 锁持有者或空值
 */
function lockOwner(path: string): {pid: number; token: string} | null {
    try {
        const [pidText, token = ""] = readFileSync(path, "utf8").trim().split(/\s+/, 2);
        const pid = Number.parseInt(pidText ?? "", 10);
        return positiveInt(pid) ? {pid, token} : null;
    } catch {
        return null;
    }
}

/**
 * 获取浏览器 Profile 独占锁
 * @param path 锁文件路径
 * @returns 可释放的锁或空值
 */
export function acquireBrowserProfileLock(path: string): BrowserProfileLock | null {
    const parent = dirname(path);
    mkdirSync(parent, {recursive: true, mode: 0o700});
    chmodSync(parent, 0o700);
    for (let attempt = 0; attempt < 3; attempt++) {
        const token = randomBytes(18).toString("base64url");
        const expected = `${process.pid} ${token}\n`;
        try {
            const descriptor = openSync(path, "wx", 0o600);
            try {
                writeSync(descriptor, expected);
            } finally {
                closeSync(descriptor);
            }
            let released = false;
            return {
                /**
                 * 释放仍由当前进程持有的 Profile 锁
                 */
                release(): void {
                    if (released) {
                        return;
                    }
                    released = true;
                    try {
                        if (readFileSync(path, "utf8") === expected) {
                            unlinkSync(path);
                        }
                    } catch {
                        // 锁已被移除时无需继续处理
                    }
                },
            };
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
                throw error;
            }
            const owner = lockOwner(path);
            if (owner && isProcessAlive(owner.pid)) {
                return null;
            }
            try {
                unlinkSync(path);
            } catch {
                return null;
            }
        }
    }
    return null;
}
