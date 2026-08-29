/**
 * @fileoverview 管理浏览器守护进程状态路径和独占锁
 */

import {execFileSync} from "node:child_process";
import {randomBytes} from "node:crypto";
import {
    chmodSync,
    closeSync,
    existsSync,
    lstatSync,
    mkdirSync,
    openSync,
    readFileSync,
    readdirSync,
    rmSync,
    unlinkSync,
    writeSync,
} from "node:fs";
import {basename, dirname, isAbsolute, join, resolve} from "node:path";

import {
    withFileLock,
    writeFileAtomic,
} from "./file-transaction.ts";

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
// 守护进程控制令牌格式
const CONTROL_TOKEN = /^[A-Za-z0-9_-]{16,128}$/;
// 守护进程状态的固定字段顺序
const DAEMON_STATE_FIELDS = [
    "version",
    "slug",
    "pid",
    "port",
    "startedAt",
    "runtimeVersion",
    "commandMarker",
    "controlToken",
] as const;
// 原子替换中断后可能遗留的临时文件后缀
const DAEMON_TEMP_SUFFIX = /^\d+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;

/**
 * 检查项目标识是否合法
 * @param value 待检查值
 * @returns 是否为合法项目标识
 */
function validSlug(value: unknown): value is string {
    return typeof value === "string" && SLUG.test(value);
}

/**
 * 从固定守护进程路径解析项目标识
 * @param path 守护进程状态路径
 * @returns 项目标识或空值
 */
function daemonStateSlug(path: string): string | null {
    const browserDir = dirname(path);
    const slugDir = dirname(browserDir);
    const projectsDir = dirname(slugDir);
    const slug = basename(slugDir);
    return isAbsolute(path)
        && basename(path) === "daemon.json"
        && basename(browserDir) === "browser"
        && basename(projectsDir) === "projects"
        && validSlug(slug)
        ? slug
        : null;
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
 * @param content 规范状态文本
 */
function privateWrite(path: string, content: string): void {
    const parent = dirname(path);
    mkdirSync(parent, {recursive: true, mode: 0o700});
    chmodSync(parent, 0o700);
    writeFileAtomic(path, content, 0o600);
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
 * 校验并规范化浏览器守护进程状态
 * @param value 待检查值
 * @param expectedSlug 状态路径对应的项目标识
 * @returns 固定字段顺序的守护进程状态
 */
function canonicalDaemonState(
    value: unknown,
    expectedSlug: string,
): BrowserDaemonState {
    const state = object(value);
    if (
        state === null
        || !exactKeys(state, DAEMON_STATE_FIELDS)
        || state.version !== 1
        || !validSlug(state.slug)
        || state.slug !== expectedSlug
        || !positiveInt(state.pid)
        || !positiveInt(state.port)
        || state.port > 65535
        || !validIsoDate(state.startedAt)
        || typeof state.runtimeVersion !== "string"
        || state.runtimeVersion.length === 0
        || state.commandMarker !== BROWSER_DAEMON_MARKER
        || typeof state.controlToken !== "string"
        || !CONTROL_TOKEN.test(state.controlToken)
    ) {
        throw new Error("Invalid browser daemon state schema");
    }
    return {
        version: 1,
        slug: state.slug,
        pid: state.pid,
        port: state.port,
        startedAt: state.startedAt,
        runtimeVersion: state.runtimeVersion,
        commandMarker: BROWSER_DAEMON_MARKER,
        controlToken: state.controlToken,
    };
}

/**
 * 序列化规范浏览器守护进程状态
 * @param state 守护进程状态
 * @returns 带一个结尾换行的 JSON
 */
function serializeDaemonState(state: BrowserDaemonState): string {
    return `${JSON.stringify(state, null, 2)}\n`;
}

/**
 * 在锁内严格读取浏览器守护进程状态
 * @param path 状态文件路径
 * @returns 有效状态或空值
 */
function readBrowserStateUnlocked(path: string): BrowserDaemonState | null {
    const slug = daemonStateSlug(path);
    if (!slug) {
        throw new Error("Invalid browser daemon state path");
    }
    let stats;
    try {
        stats = lstatSync(path);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
    if (!stats.isFile()) {
        throw new Error("Browser daemon state must be a regular file, not a symlink");
    }
    const bytes = readFileSync(path);
    if (bytes.byteLength === 0) {
        throw new Error("Browser daemon state is empty");
    }
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error("Browser daemon state is not valid UTF-8");
    }
    if (content.includes("\0") || content.includes("\r")) {
        throw new Error("Browser daemon state contains invalid text bytes");
    }
    if (!content.endsWith("\n") || content.endsWith("\n\n")) {
        throw new Error("Browser daemon state must have exactly one final newline");
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(content) as unknown;
    } catch {
        throw new Error("Browser daemon state contains invalid JSON");
    }
    const state = canonicalDaemonState(parsed, slug);
    if (content !== serializeDaemonState(state)) {
        throw new Error("Browser daemon state contains non-canonical JSON bytes");
    }
    return state;
}

/**
 * 清理守护进程状态的原子替换临时文件
 * @param path 状态文件路径
 */
function cleanupDaemonStateTemps(path: string): void {
    const parent = dirname(path);
    if (!existsSync(parent)) {
        return;
    }
    const prefix = `${basename(path)}.`;
    for (const name of readdirSync(parent)) {
        if (name.startsWith(prefix) && DAEMON_TEMP_SUFFIX.test(name.slice(prefix.length))) {
            rmSync(join(parent, name), {force: true});
        }
    }
}

/**
 * 严格读取浏览器守护进程状态
 * @param path 状态文件路径
 * @returns 文件不存在时为空值，否则返回有效状态
 */
export function readBrowserState(path: string): BrowserDaemonState | null {
    return readBrowserStateUnlocked(path);
}

/**
 * 写入或重试同一浏览器守护进程状态
 * @param path 状态文件路径
 * @param state 守护进程状态
 */
export function writeBrowserState(path: string, state: BrowserDaemonState): void {
    const slug = daemonStateSlug(path);
    if (!slug) {
        throw new Error("Invalid browser daemon state path");
    }
    const canonical = canonicalDaemonState(state, slug);
    const parent = dirname(path);
    mkdirSync(parent, {recursive: true, mode: 0o700});
    chmodSync(parent, 0o700);
    withFileLock(path, "browser daemon state write", () => {
        cleanupDaemonStateTemps(path);
        const existing = readBrowserStateUnlocked(path);
        if (existing) {
            if (serializeDaemonState(existing) === serializeDaemonState(canonical)) {
                return;
            }
            throw new Error("Browser daemon state identity conflicts with existing state");
        }
        privateWrite(path, serializeDaemonState(canonical));
        readBrowserStateUnlocked(path);
    });
}

/**
 * 删除仍匹配预期身份的浏览器守护进程状态
 * @param path 状态文件路径
 * @param expected 可选的预期守护进程身份
 */
export function removeBrowserState(
    path: string,
    expected?: BrowserDaemonState,
): void {
    const slug = daemonStateSlug(path);
    if (!slug) {
        throw new Error("Invalid browser daemon state path");
    }
    const canonicalExpected = expected
        ? canonicalDaemonState(expected, slug)
        : null;
    withFileLock(path, "browser daemon state removal", () => {
        if (canonicalExpected) {
            const current = readBrowserStateUnlocked(path);
            if (
                !current
                || serializeDaemonState(current) !== serializeDaemonState(canonicalExpected)
            ) {
                return;
            }
        }
        rmSync(path, {force: true});
        cleanupDaemonStateTemps(path);
    });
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
    if (!daemonStateSlug(path)) {
        throw new Error("Invalid browser daemon state path");
    }
    return withFileLock(path, "browser daemon stale-state recovery", () => {
        let state: BrowserDaemonState | null;
        try {
            state = readBrowserStateUnlocked(path);
        } catch {
            rmSync(path, {force: true});
            cleanupDaemonStateTemps(path);
            return true;
        }
        if (!state) {
            cleanupDaemonStateTemps(path);
            return false;
        }
        if (verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
            return false;
        }
        rmSync(path, {force: true});
        cleanupDaemonStateTemps(path);
        return true;
    });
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
