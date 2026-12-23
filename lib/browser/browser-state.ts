/**
 * @fileoverview 管理浏览器守护进程状态路径和独占锁
 */

import childProcess from "node:child_process";
import {randomBytes} from "node:crypto";
import {
    chmodSync,
    lstatSync,
    readFileSync,
    realpathSync,
    rmSync,
    existsSync,
} from "node:fs";
import {basename, dirname, isAbsolute, join, resolve} from "node:path";

import {slugCacheKey} from "../config/settings.ts";
import {assertProjectSlug} from "../db";
import {
    withFileLock,
    writeFileAtomic,
} from "../atomic-file.ts";

// 浏览器启动配置的环境变量名
export const BROWSER_LAUNCH_ENV = {
    CDP_ENDPOINT: "PARAX_BROWSER_CDP_ENDPOINT",
    EXECUTABLE_PATH: "PARAX_BROWSER_EXECUTABLE_PATH",
    HEADLESS: "PARAX_BROWSER_HEADLESS",
    CHROMIUM_PROFILE: "PARAX_CHROMIUM_PROFILE",
} as const;

// 浏览器守护进程命令行身份标记
export const BROWSER_DAEMON_MARKER = "parax-browser-daemon";

/**
 * 项目浏览器运行时路径
 */
export interface BrowserPaths {
    projectBrowserDir: string;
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

// 浏览器运行目录允许的项目代号长度上限
export const BROWSER_SLUG_LIMIT = 128;
// 编码后的工作树路径须能放进单个目录名
export const WORKTREE_KEY = /^(?!\.{1,2}$)[A-Za-z0-9_.!~*'()%-]{1,255}$/;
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

/**
 * 校验浏览器目录的项目代号和长度
 * @param slug 项目标识
 */
function assertBrowserSlug(slug: string): void {
    assertProjectSlug(slug);
    if (slug.length > BROWSER_SLUG_LIMIT) {
        throw new Error("Invalid project slug");
    }
}

/**
 * 按物理路径比较浏览器目录和程序，尚未创建的路径沿用原拼写
 * @param path 本地路径
 */
export function browserPathKey(path: string): string {
    try {
        return slugCacheKey(realpathSync.native(path));
    } catch {
        return slugCacheKey(path);
    }
}

/**
 * 返回次工作树的浏览器目录键，主工作树沿用项目目录
 * @param repoRoot 当前仓库根目录
 */
export function worktreeBrowserKey(repoRoot: string): string | undefined {
    const marker = join(repoRoot, ".git");
    if (lstatSync(marker, {throwIfNoEntry: false})?.isFile()
        && /^gitdir: .*[/\\]worktrees[/\\][^/\\]+$/.test(readFileSync(marker, "utf8").trim())) {
        return browserPathKey(resolve(repoRoot));
    }
}

/**
 * 从固定守护进程路径解析项目标识
 * @param path 守护进程状态路径
 * @returns 项目标识或空值
 */
function daemonStateSlug(path: string): string | null {
    let browserDir = dirname(path);
    const parent = dirname(browserDir);
    if (basename(parent) === "worktrees" && basename(dirname(parent)) === "browser" && WORKTREE_KEY.test(basename(browserDir))) {
        browserDir = dirname(parent);
    }
    const slugDir = dirname(browserDir);
    if (!isAbsolute(path) || basename(path) !== "daemon.json" || basename(browserDir) !== "browser"
        || basename(dirname(slugDir)) !== "projects") {
        return null;
    }
    const slug = basename(slugDir);
    assertBrowserSlug(slug);
    return slug;
}

/**
 * 优先使用显式指定的 Profile，否则跟随浏览器运行目录
 * @param browserDir 浏览器运行目录
 * @param explicit 显式 Profile 路径
 * @param env 环境变量
 * @returns 绝对 Profile 路径
 */
export function resolveBrowserProfileDir(
    browserDir: string,
    explicit?: string,
    env: Readonly<Record<string, string | undefined>> = process.env,
): string {
    const selected = explicit?.trim() || env[BROWSER_LAUNCH_ENV.CHROMIUM_PROFILE]?.trim();
    if (selected) {
        if (!isAbsolute(selected)) {
            throw new Error("Browser Profile path must be absolute");
        }
        return resolve(selected);
    }
    return join(resolve(browserDir), "chromium-profile");
}

/**
 * 构建项目浏览器运行时路径
 * @param stateRoot ParaX 状态根目录
 * @param slug 项目标识
 * @param profileDir 可选 Profile 路径
 * @param worktreeKey 次工作树的目录键
 * @returns 浏览器运行时路径
 */
export function browserPaths(stateRoot: string, slug: string, profileDir?: string, worktreeKey?: string): BrowserPaths {
    assertBrowserSlug(slug);
    const projectBrowserDir = join(stateRoot, "projects", slug, "browser");
    let browserDir = projectBrowserDir;
    if (worktreeKey !== undefined) {
        if (!WORKTREE_KEY.test(worktreeKey)) {
            throw new Error("Invalid browser worktree key");
        }
        browserDir = join(browserDir, "worktrees", worktreeKey);
    }
    const resolvedProfile = resolveBrowserProfileDir(browserDir, profileDir);
    return {
        projectBrowserDir,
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
 * @param configured 显式选定的目录
 */
export function cleanBrowserSingletonLocks(
    profileDir: string,
    configured = process.env[BROWSER_LAUNCH_ENV.CHROMIUM_PROFILE],
): void {
    if (!isAbsolute(profileDir)) {
        return;
    }
    const resolvedProfile = resolve(profileDir);
    const configuredProfile = configured && isAbsolute(configured) ? resolve(configured) : null;
    if (basename(resolvedProfile) !== "chromium-profile" && resolvedProfile !== configuredProfile) {
        return;
    }
    for (const name of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
        rmSync(join(resolvedProfile, name), {force: true});
    }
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
    return Object.keys(value).length === expected.length && expected.every((key) => Object.hasOwn(value, key));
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
 * 读取并校验浏览器守护进程状态
 * @param path 状态文件路径
 * @returns 有效状态或空值
 */
export function readBrowserState(path: string): BrowserDaemonState | null {
    const slug = daemonStateSlug(path);
    if (!slug) {
        throw new Error("Invalid browser daemon state path");
    }
    const stats = lstatSync(path, {throwIfNoEntry: false});
    if (!stats) {
        return null;
    }
    if (!stats.isFile()) {
        throw new Error("Browser daemon state must be a regular file, not a symlink");
    }
    return canonicalDaemonState(JSON.parse(readFileSync(path, "utf8")), slug);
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
    withFileLock(path, "browser daemon state write", () => {
        chmodSync(dirname(path), 0o700);
        const existing = readBrowserState(path);
        if (existing) {
            if (serializeDaemonState(existing) === serializeDaemonState(canonical)) {
                return;
            }
            throw new Error("Browser daemon state identity conflicts with existing state");
        }
        writeFileAtomic(path, serializeDaemonState(canonical), 0o600);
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
    const canonicalExpected = expected ? canonicalDaemonState(expected, slug) : null;
    withFileLock(path, "browser daemon state removal", () => {
        if (canonicalExpected) {
            const current = readBrowserState(path);
            if (
                !current
                || serializeDaemonState(current) !== serializeDaemonState(canonicalExpected)
            ) {
                return;
            }
        }
        rmSync(path, {force: true});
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
    let command: string | undefined;
    try {
        if (process.platform === "linux") {
            return readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ").trim();
        }
        if (process.platform === "darwin") {
            return childProcess.execFileSync("ps", ["-p", String(pid), "-o", "command="], {
                encoding: "utf8",
                stdio: ["ignore", "pipe", "ignore"],
            }).trim();
        }
        if (process.platform === "win32") {
            const options = {encoding: "utf8" as const, stdio: "pipe" as const};
            try {
                command = childProcess.execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
                    `$ErrorActionPreference='Stop'; (Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`,
                ], options).trim();
            } catch {
                command = childProcess.execFileSync("wmic", ["process", "where", `processid=${pid}`, "get", "commandline", "/value"],
                    options).trim().replace(/^CommandLine=/i, "");
            }
        }
    } catch (error) {
        if (isProcessAlive(pid)) {
            throw error;
        }
    }
    if (command === "" && isProcessAlive(pid)) {
        throw new Error(`Could not read command line for process ${pid}`);
    }
    return command ?? "";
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
            state = readBrowserState(path);
        } catch {
            rmSync(path, {force: true});
            return true;
        }
        if (!state) {
            return false;
        }
        if (verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
            return false;
        }
        rmSync(path, {force: true});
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
 * 读取 Profile 锁持有者的进程号
 * @param path 锁文件路径
 */
export function browserProfileOwner(path: string): number | null {
    try {
        const pid = Number.parseInt(readFileSync(path, "utf8"), 10);
        return positiveInt(pid) ? pid : null;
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
    return withFileLock(path, "browser profile ownership", () => {
        const owner = browserProfileOwner(path);
        if (owner && isProcessAlive(owner)) {
            return null;
        }
        chmodSync(dirname(path), 0o700);
        const expected = `${process.pid} ${randomBytes(18).toString("base64url")}\n`;
        writeFileAtomic(path, expected, 0o600);
        return {
            /**
             * 仅删除当前句柄发布的所有者记录
             */
            release(): void {
                withFileLock(path, "browser profile release", () => {
                    if (existsSync(path) && readFileSync(path, "utf8") === expected) {
                        rmSync(path);
                    }
                });
            },
        };
    });
}
