/**
 * @fileoverview 探测进程状态、读取命令行和终止进程组
 */

import childProcess, {type ChildProcess} from "node:child_process";
import {readFileSync} from "node:fs";

/**
 * 检查进程是否仍存活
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
 * @param throwIfAlive 读取失败且进程仍存活时是否抛错
 * @param execFileSync 调用方读取系统命令输出的函数
 * @returns 进程命令行或空字符串
 */
export function processCommand(pid: number, throwIfAlive = false, execFileSync = childProcess.execFileSync): string {
    if (!isProcessAlive(pid)) {
        return "";
    }
    let command: string | undefined;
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
            const options = {encoding: "utf8" as const, stdio: "pipe" as const};
            try {
                command = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
                    `$ErrorActionPreference='Stop'; (Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`,
                ], options).trim();
            } catch {
                command = execFileSync("wmic", ["process", "where", `processid=${pid}`, "get", "commandline", "/value"],
                    options).trim().replace(/^CommandLine=/i, "");
            }
        }
    } catch (error) {
        if (throwIfAlive && isProcessAlive(pid)) {
            throw error;
        }
    }
    if (throwIfAlive && command === "" && isProcessAlive(pid)) {
        throw new Error(`Could not read command line for process ${pid}`);
    }
    return command ?? "";
}

/**
 * 优先终止进程组，组信号发送失败时改为单独终止进程
 * @param pid 进程编号
 * @param signal 终止信号
 * @param child 启动失败时用于单独终止子进程的句柄
 * @returns 是否成功发送信号
 */
export function terminateProcessGroup(pid: number, signal: NodeJS.Signals = "SIGTERM", child?: ChildProcess): boolean {
    if (process.platform !== "win32") {
        try {
            return process.kill(-pid, signal);
        } catch {
            // 进程组已消失时仍可单独终止进程
        }
    }
    try {
        return child ? child.kill(signal) : process.kill(pid, signal);
    } catch {
        return false;
    }
}
