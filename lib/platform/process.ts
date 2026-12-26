/**
 * @fileoverview 探测进程状态、读取命令行和终止进程组
 */

import childProcess, {type ChildProcess} from "node:child_process";
import {readdirSync, readFileSync} from "node:fs";

/**
 * 读取 Linux 进程状态和组号，跳过带空格或括号的进程名
 * @param pid 进程号
 */
export function linuxStat(pid: number) {
    try {
        const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
        const [state, , group] = stat.slice(stat.lastIndexOf(")") + 2).split(" ", 3);
        return {alive: state !== "Z" && state !== "X", group: Number(group)};
    } catch {
        return null;
    }
}

/**
 * 向进程或进程组发信号，区分无权限和目标已退出
 * @param target 正数为进程号，负数为进程组号
 * @param signal 信号名，零表示探活
 */
export function sendProcessSignal(target: number, signal: NodeJS.Signals | 0) {
    try {
        process.kill(target, signal);
        return true;
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ESRCH" || (signal === 0 && code === "EPERM")) {
            return code === "EPERM";
        }
        throw error;
    }
}

/**
 * 判断进程或同组成员是否仍在运行
 * @param pid 受管进程号
 * @param processGroupId 独立进程组号
 */
export function processOrGroupAlive(pid: number, processGroupId?: number | null): boolean {
    const linux = process.platform === "linux";
    if (pid > 0 && sendProcessSignal(pid, 0) && (!linux || linuxStat(pid)?.alive !== false)) {
        return true;
    }
    if (!processGroupId || process.platform === "win32" || !sendProcessSignal(-processGroupId, 0)) {
        return false;
    }
    // 组长已退，排除只剩僵尸的进程组
    return !linux || readdirSync("/proc").some((name) => {
        const stat = Number(name) ? linuxStat(Number(name)) : null;
        return stat?.group === processGroupId && stat.alive;
    });
}

/**
 * 检查进程是否仍存活
 * @param pid 进程编号
 * @returns 进程是否存活
 */
export function isProcessAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) {
        return false;
    }
    if (process.platform === "linux" && linuxStat(pid)?.alive === false) {
        return false;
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
            command = readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ").trim();
        }
        if (process.platform === "darwin") {
            command = execFileSync("ps", ["-p", String(pid), "-o", "command="], {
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
