/**
 * @fileoverview 在无图形会话的 Linux 环境管理临时 Xvfb 显示器
 */

import {existsSync} from "node:fs";

/**
 * ParaX 创建的 Xvfb 进程句柄
 */
export interface BrowserXvfbHandle {
    display: string;
    close(): Promise<void>;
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
 * @param xdpyinfo 显示探测工具路径
 * @returns 显示器编号是否空闲
 */
function displayIsFree(display: number, xdpyinfo: string | null): boolean {
    if (!xdpyinfo) {
        return !existsSync(`/tmp/.X11-unix/X${display}`) && !existsSync(`/tmp/.X${display}-lock`);
    }
    const result = Bun.spawnSync([xdpyinfo, "-display", `:${display}`], {
        stdout: "ignore",
        stderr: "ignore",
        timeout: 2_000,
    });
    return result.exitCode !== 0;
}

/**
 * 查找可用的 X 显示器编号
 * @param xdpyinfo 显示探测工具路径
 * @returns 可用编号或空值
 */
function findFreeDisplay(xdpyinfo: string | null): number | null {
    for (let display = 99; display <= 120; display++) {
        if (displayIsFree(display, xdpyinfo)) {
            return display;
        }
    }
    return null;
}

/**
 * 启动并等待临时 Xvfb 显示器
 * @returns 可核对所有权并关闭的 Xvfb 句柄
 */
export async function spawnBrowserXvfb(): Promise<BrowserXvfbHandle> {
    const xdpyinfo = Bun.which("xdpyinfo");
    const displayNumber = findFreeDisplay(xdpyinfo);
    if (displayNumber === null) {
        throw new Error("No free X display in range :99-:120");
    }
    const display = `:${displayNumber}`;
    const child = Bun.spawn(["Xvfb", display, "-screen", "0", "1920x1080x24", "-ac"], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
    });
    child.unref();

    let ready = false;
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline) {
        await Bun.sleep(100);
        if (child.exitCode !== null) {
            throw new Error(`Xvfb on ${display} exited during startup with code ${child.exitCode}`);
        }
        if (xdpyinfo ? !displayIsFree(displayNumber, xdpyinfo) : existsSync(`/tmp/.X11-unix/X${displayNumber}`)) {
            ready = true;
            break;
        }
    }
    if (!ready) {
        try {
            child.kill("SIGKILL");
        } catch {
            // 已退出的进程无需再次终止
        }
        throw new Error(`Xvfb on ${display} did not become ready`);
    }

    return {
        display,
        /**
         * 关闭自有显示进程并等待退出
         */
        async close(): Promise<void> {
            if (child.exitCode === null && child.signalCode === null) {
                child.kill("SIGTERM");
                await Promise.race([child.exited, Bun.sleep(500)]);
                if (child.exitCode === null && child.signalCode === null) {
                    child.kill("SIGKILL");
                }
            }
            await child.exited;
        },
    };
}
