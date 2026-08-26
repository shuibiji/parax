/**
 * @fileoverview 运行安装阶段的外部命令并收集诊断输出
 */

import {spawn} from "node:child_process";

// 单个输出流保留的最大字节数
const MAX_CAPTURE_BYTES = 512 * 1024;

/**
 * 安装命令执行结果
 */
export interface SetupCommandResult {
    ok: boolean;
    exitCode: number | null;
    stdout: string;
    stderr: string;
    error: string;
}

/**
 * 安装命令选项
 */
export interface SetupCommandOptions {
    cwd: string;
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
}

/**
 * 只保留输出末尾的诊断内容
 * @param current 已收集内容
 * @param chunk 新输出块
 * @returns 限制大小后的内容
 */
function appendTail(current: string, chunk: Buffer): string {
    const combined = current + chunk.toString();
    if (Buffer.byteLength(combined) <= MAX_CAPTURE_BYTES) {
        return combined;
    }
    return combined.slice(-MAX_CAPTURE_BYTES);
}

/**
 * 生成失败命令的诊断文字
 * @param result 命令执行结果
 * @returns 可展示的错误详情
 */
export function setupCommandError(result: SetupCommandResult): string {
    return result.stderr.trim()
        || result.stdout.trim()
        || result.error
        || `Command exited ${result.exitCode ?? "unknown"}`;
}

/**
 * 异步执行安装命令并隐藏冗长过程输出
 * @param command 可执行命令
 * @param args 命令参数
 * @param options 运行目录环境和超时
 * @returns 命令状态和诊断输出
 */
export function runSetupCommand(
    command: string,
    args: readonly string[],
    options: SetupCommandOptions,
): Promise<SetupCommandResult> {
    return new Promise((resolve) => {
        let stdout = "";
        let stderr = "";
        let error = "";
        let settled = false;
        const child = spawn(command, [...args], {
            cwd: options.cwd,
            env: options.env ?? process.env,
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true,
        });
        const timeoutMs = options.timeoutMs ?? 300_000;
        const timer = setTimeout(() => {
            error = `Command timed out after ${timeoutMs}ms`;
            child.kill("SIGTERM");
        }, timeoutMs);

        child.stdout.on("data", (chunk: Buffer) => {
            stdout = appendTail(stdout, chunk);
        });
        child.stderr.on("data", (chunk: Buffer) => {
            stderr = appendTail(stderr, chunk);
        });
        child.on("error", (cause) => {
            error = cause.message;
        });
        child.on("close", (exitCode) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            resolve({
                ok: exitCode === 0 && error === "",
                exitCode,
                stdout,
                stderr,
                error,
            });
        });
    });
}
