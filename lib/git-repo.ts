/**
 * @fileoverview 查询 Git 仓库，统一远端地址和分支文件名片段
 */

import {spawnSync} from "node:child_process";

/**
 * 读取去掉首尾空白的 Git 输出，命令失败时返回 null
 * @param args Git 子命令及参数
 * @param cwd Git 工作目录，默认使用当前目录
 */
export function gitOutput(args: readonly string[], cwd?: string): string | null {
    const result = Bun.spawnSync(["git", ...args], {cwd, stdout: "pipe", stderr: "pipe"});
    return result.exitCode === 0 ? result.stdout.toString().trim() : null;
}

/**
 * 根据 origin 地址识别 Git 托管平台
 * @param cwd Git 工作目录，默认使用当前目录
 */
export function detectGitHost(cwd?: string): "github" | "gitlab" | "unknown" {
    const remote = spawnSync("git", ["remote", "get-url", "origin"], {cwd, encoding: "utf8", timeout: 15_000});
    if (remote.status !== 0 || remote.error) {
        return "unknown";
    }
    if (remote.stdout.includes("github.com")) {
        return "github";
    }
    return remote.stdout.includes("gitlab") ? "gitlab" : "unknown";
}

/**
 * 执行 Git 命令并保留退出状态
 * @param args Git 参数
 * @param cwd 工作目录
 * @param env 本次 Git 查询的环境
 * @returns 退出码、标准输出和错误输出
 */
export function gitResult(args: string[], cwd: string, env: Readonly<NodeJS.ProcessEnv> = process.env): {exitCode: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync(["git", ...args], {
        cwd,
        env: {
            ...env,
            GIT_TERMINAL_PROMPT: "0",
        },
        stdout: "pipe",
        stderr: "pipe",
        timeout: 20_000,
    });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString().trim(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 将 Git 远端统一成小写主机名和保留大小写的仓库路径
 * @param raw 远端地址
 */
export function normalizeGitRemote(raw: string): string {
    const remote = raw.trim().replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/\.git$/, "");
    if (remote.includes("://")) {
        const url = new URL(remote);
        return url.host.toLowerCase() + url.pathname;
    }
    const scp = /^[^/@]+@([^/:]+):(.*)$/.exec(remote);
    if (scp) {
        return `${scp[1]!.toLowerCase()}/${scp[2]!.replace(/^\/+/, "")}`;
    }
    return remote.replace(/^(?:[^/@]+@)?([^/:]+(?::\d+)?)(?::\/*|\/)/, (_, host: string) => `${host.toLowerCase()}/`);
}

/**
 * 将 Git 分支名转换为安全文件名片段
 * @param raw 原始分支名
 * @returns 清理后的分支名或 unknown
 */
export function sanitizeBranch(raw: string): string {
    const cleaned = raw
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return cleaned.length ? cleaned : "unknown";
}
