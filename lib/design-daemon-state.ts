/**
 * @fileoverview 管理设计守护进程的状态文件锁和进程身份
 */

import childProcess from "node:child_process";
import {randomUUID} from "node:crypto";
import {existsSync, readFileSync, unlinkSync} from "node:fs";
import {join} from "node:path";

import {withFileLock, writeFileAtomic} from "./file-transaction.ts";
import {safeSlug} from "./project-settings.ts";

// 设计守护进程的命令标记
export const DESIGN_DAEMON_MARKER = "parax-design-daemon";

/**
 * 设计守护进程的持久状态
 */
export interface DesignDaemonState {
    pid: number;
    port: number;
    startedAt: string;
    version: string;
    serverPath: string;
    cmdlineMarker: string;
}

/**
 * 生成设计守护进程的状态路径
 * @param stateRoot ParaX 状态根目录
 * @param slug 项目代号
 * @returns 项目目录状态文件和锁文件路径
 */
export function designDaemonPaths(stateRoot: string, slug: string): {
    projectDir: string;
    stateFile: string;
    lockFile: string;
} {
    const projectDir = join(stateRoot, "projects", safeSlug(slug));
    return {
        projectDir,
        stateFile: join(projectDir, "design.json"),
        lockFile: join(projectDir, "design.json.lock"),
    };
}

/**
 * 检查未知值是否为有效守护进程状态
 * @param value 待检查值
 * @returns 是否为有效状态
 */
function isState(value: unknown): value is DesignDaemonState {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return false;
    }
    const state = value as Partial<DesignDaemonState>;
    return Object.keys(state).sort().join(",") === "cmdlineMarker,pid,port,serverPath,startedAt,version"
        && Number.isInteger(state.pid) && state.pid! > 0
        && Number.isInteger(state.port) && state.port! > 0 && state.port! <= 65535
        && typeof state.startedAt === "string" && Number.isFinite(Date.parse(state.startedAt))
        && typeof state.version === "string" && state.version.length > 0
        && typeof state.serverPath === "string" && state.serverPath.length > 0
        && state.cmdlineMarker === DESIGN_DAEMON_MARKER;
}

/**
 * 读取设计守护进程状态
 * @param stateFile 状态文件路径
 * @returns 有效状态或空值
 */
export function readDesignDaemonState(stateFile: string): DesignDaemonState | null {
    try {
        const parsed = JSON.parse(readFileSync(stateFile, "utf8")) as unknown;
        if (!isState(parsed)) {
            throw new Error(`invalid design daemon state: ${stateFile}`);
        }
        return parsed;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
}

/**
 * 原子写入设计守护进程状态
 * @param stateFile 状态文件路径
 * @param state 守护进程状态
 */
export function writeDesignDaemonState(stateFile: string, state: DesignDaemonState): void {
    if (!isState(state)) {
        throw new Error("invalid design daemon state");
    }
    writeFileAtomic(stateFile, `${JSON.stringify(state, null, 2)}\n`, 0o600);
}

/**
 * 删除设计守护进程状态文件
 * @param stateFile 状态文件路径
 */
export function removeDesignDaemonState(stateFile: string): void {
    try {
        unlinkSync(stateFile);
    } catch {
        // 状态文件不存在时保持幂等
    }
}

/**
 * 检查进程是否仍然存活
 * @param pid 进程编号
 * @returns 进程是否存活
 */
export function isProcessAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) {
        return false;
    }
    if (process.platform === "linux") {
        try {
            const state = readFileSync(`/proc/${pid}/stat`, "utf8").match(/^.*\)\s+([A-Z])/s)?.[1];
            if (state === "Z" || state === "X") {
                return false;
            }
        } catch {
            // 无法读取 proc 状态时继续使用进程信号检查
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
 * @returns 进程命令行或空字符串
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
            return childProcess.execFileSync("ps", ["-p", String(pid), "-o", "command="], {
                encoding: "utf8",
                stdio: ["ignore", "pipe", "ignore"],
            }).trim();
        }
        if (process.platform === "win32") {
            const options = {encoding: "utf8" as const, stdio: "pipe" as const};
            try {
                return childProcess.execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
                    `$ErrorActionPreference='Stop'; (Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`,
                ], options).trim();
            } catch {
                return childProcess.execFileSync("wmic", ["process", "where", `processid=${pid}`, "get", "commandline", "/value"],
                    options).trim().replace(/^CommandLine=/i, "");
            }
        }
    } catch {
        // 无法读取命令行时返回空字符串
    }
    return "";
}

/**
 * 核对设计守护进程的命令标记
 * @param pid 进程编号
 * @param marker 命令标记
 * @returns 进程身份是否匹配
 */
export function verifyDesignDaemonIdentity(pid: number, marker: string): boolean {
    return marker.length > 0 && processCommand(pid).includes(marker);
}

/**
 * 设计守护进程的独占锁
 */
export interface DesignDaemonLock {
    release(): void;
}

/**
 * 获取设计守护进程独占锁
 * @param lockFile 锁文件路径
 * @returns 可释放的锁或空值
 */
export function acquireDesignDaemonLock(lockFile: string): DesignDaemonLock | null {
    return withFileLock(lockFile, "design daemon lock acquisition", () => {
        if (existsSync(lockFile) && isProcessAlive(Number.parseInt(readFileSync(lockFile, "utf8"), 10))) {
            return null;
        }
        const owner = `${process.pid} ${randomUUID()}\n`;
        writeFileAtomic(lockFile, owner, 0o600);
        return {
            /**
             * 仅释放当前句柄取得的锁
             */
            release(): void {
                withFileLock(lockFile, "design daemon lock release", () => {
                    if (existsSync(lockFile) && readFileSync(lockFile, "utf8") === owner) {
                        unlinkSync(lockFile);
                    }
                });
            },
        };
    });
}
