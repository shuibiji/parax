/**
 * @fileoverview 在无图形会话的 Linux 环境管理临时 Xvfb 显示器
 */

import {readFileSync} from "node:fs";

/**
 * ParaX 创建的 Xvfb 进程句柄
 */
export interface BrowserXvfbHandle {
    pid: number;
    display: string;
    isOwned(): boolean;
    close(): void;
}

/**
 * 判断当前浏览器会话是否需要启动 Xvfb
 * @param options 浏览器模式平台和环境变量
 * @returns 是否需要启动 Xvfb
 */
export function shouldSpawnBrowserXvfb(options: {
    headed: boolean;
    platform: NodeJS.Platform;
    env: Readonly<Record<string, string | undefined>>;
}): boolean {
    return options.headed
        && options.platform === "linux"
        && !options.env.DISPLAY
        && !options.env.WAYLAND_DISPLAY;
}

/**
 * 检查 X 显示器编号是否空闲
 * @param display 显示器编号
 * @returns 显示器编号是否空闲
 */
function displayIsFree(display: number): boolean {
    const result = Bun.spawnSync(["xdpyinfo", "-display", `:${display}`], {
        stdout: "ignore",
        stderr: "ignore",
        timeout: 2_000,
    });
    return result.exitCode !== 0;
}

/**
 * 查找可用的 X 显示器编号
 * @returns 可用编号或空值
 */
function findFreeDisplay(): number | null {
    for (let display = 99; display <= 120; display++) {
        if (displayIsFree(display)) {
            return display;
        }
    }
    return null;
}

/**
 * 读取进程启动时间
 * @param pid 进程编号
 * @returns 启动时间或空字符串
 */
function processStartTime(pid: number): string {
    const result = Bun.spawnSync(["ps", "-p", String(pid), "-o", "lstart="], {
        stdout: "pipe",
        stderr: "ignore",
        timeout: 2_000,
    });
    return result.exitCode === 0 ? result.stdout.toString().trim() : "";
}

/**
 * 读取进程命令行
 * @param pid 进程编号
 * @returns 进程命令行或空字符串
 */
function processCommand(pid: number): string {
    try {
        return readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ").trim();
    } catch {
        return "";
    }
}

/**
 * 核对 Xvfb 进程的命令和启动时间
 * @param pid 进程编号
 * @param startTime 预期启动时间
 * @returns 进程是否属于当前句柄
 */
function ownsProcess(pid: number, startTime: string): boolean {
    return startTime.length > 0
        && processCommand(pid).toLowerCase().includes("xvfb")
        && processStartTime(pid) === startTime;
}

/**
 * 启动并等待临时 Xvfb 显示器
 * @returns 可核对所有权并关闭的 Xvfb 句柄
 */
export async function spawnBrowserXvfb(): Promise<BrowserXvfbHandle> {
    const displayNumber = findFreeDisplay();
    if (displayNumber === null) {
        throw new Error("No free X display in range :99-:120");
    }
    const display = `:${displayNumber}`;
    const process = Bun.spawn(["Xvfb", display, "-screen", "0", "1920x1080x24", "-ac"], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
    });
    process.unref();

    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline) {
        await Bun.sleep(100);
        if (!displayIsFree(displayNumber)) {
            break;
        }
        if (process.exitCode !== null) {
            throw new Error(`Xvfb on ${display} exited during startup with code ${process.exitCode}`);
        }
    }
    if (displayIsFree(displayNumber)) {
        try {
            process.kill("SIGKILL");
        } catch {
            // 已退出的进程无需再次终止
        }
        throw new Error(`Xvfb on ${display} did not become ready`);
    }

    const startTime = processStartTime(process.pid);
    let closed = false;
    return {
        pid: process.pid,
        display,
        /**
         * 判断虚拟显示进程是否仍由当前句柄持有
         * @returns 是否仍持有进程
         */
        isOwned(): boolean {
            return !closed && ownsProcess(process.pid, startTime);
        },
        /**
         * 停止仍由当前句柄持有的虚拟显示进程
         */
        close(): void {
            if (closed) {
                return;
            }
            closed = true;
            if (!ownsProcess(process.pid, startTime)) {
                return;
            }
            try {
                process.kill("SIGTERM");
            } catch {
                // 已退出的进程无需再次终止
            }
        },
    };
}
