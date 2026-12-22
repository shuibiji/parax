#!/usr/bin/env bun
/**
 * @fileoverview 把 Claude 生命周期事件交给 ParaX API 中断恢复运行时
 */

import {appendFileSync, mkdirSync} from "node:fs";
import {dirname, join} from "node:path";

import {
    handleClaudeRecoveryHook,
    type ClaudeRecoveryHookInput,
} from "../../../lib/api-recovery/claude-recovery.ts";
import {paraxStateRoot} from "../../../lib/config/settings.ts";

/**
 * 读取带上限的 Hook 标准输入
 * @returns Hook 原始输入
 */
function readStdin(): Promise<string> {
    return new Promise((resolveInput) => {
        let buffer = "";
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        /**
         * 完成标准输入读取并清理计时器
         */
        const finish = (): void => {
            if (settled) {
                return;
            }
            settled = true;
            if (timer) {
                clearTimeout(timer);
            }
            resolveInput(buffer);
        };
        process.stdin.setEncoding("utf8");
        process.stdin.on("data", (chunk) => {
            buffer += chunk;
        });
        process.stdin.on("end", finish);
        process.stdin.on("error", finish);
        timer = setTimeout(finish, 2_000);
    });
}

/**
 * 记录不含 Hook 输入内容的本机错误
 * @param message 错误信息
 */
function logHookError(message: string): void {
    try {
        const path = join(paraxStateRoot(), "hook-errors.log");
        mkdirSync(dirname(path), {recursive: true, mode: 0o700});
        appendFileSync(
            path,
            `${new Date().toISOString()} recovery-hook: ${message}\n`,
            {encoding: "utf8", mode: 0o600},
        );
    } catch {
        // Hook 错误日志失败不能阻断 Claude 会话
    }
}

/**
 * 处理一次 Claude Hook 调用
 * @returns Hook 完成后的 Promise
 */
async function main(): Promise<void> {
    const raw = await readStdin();
    if (!raw.trim()) {
        return;
    }
    let input: ClaudeRecoveryHookInput;
    try {
        input = JSON.parse(raw) as ClaudeRecoveryHookInput;
    } catch {
        return;
    }
    try {
        const result = handleClaudeRecoveryHook(input);
        if (result.output) {
            process.stdout.write(JSON.stringify(result.output));
        }
    } catch (error) {
        logHookError((error as Error).message);
    }
}

if (import.meta.main) {
    main().catch((error) => {
        logHookError((error as Error).message);
    });
}
