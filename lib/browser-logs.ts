/**
 * @fileoverview 追加浏览器诊断日志，按完整行裁剪旧记录
 */

import {appendFileSync, chmodSync, closeSync, lstatSync, mkdirSync, openSync, readSync, writeFileSync} from "node:fs";
import {dirname} from "node:path";

/**
 * 追加一行日志，超限时保留最近的完整行
 * @param path 日志路径
 * @param line 带换行的记录
 * @param limit 文件字节上限
 */
function appendLine(path: string, line: string, limit: number): void {
    const bytes = Buffer.byteLength(line);
    if (bytes > limit) {
        throw new Error("Browser log entry exceeds the size limit");
    }
    const stat = lstatSync(path, {throwIfNoEntry: false});
    if (stat && !stat.isFile()) {
        throw new Error("Browser log must be a regular file");
    }
    if (stat && (stat.mode & 0o777) !== 0o600) {
        chmodSync(path, 0o600);
    }
    if (!stat) {
        mkdirSync(dirname(path), {recursive: true, mode: 0o700});
    } else if (stat.size + bytes > limit) {
        const tail = Buffer.alloc(Math.floor((limit - bytes) / 2));
        const fd = openSync(path, "r");
        try {
            readSync(fd, tail, 0, tail.length, stat.size - tail.length);
        } finally {
            closeSync(fd);
        }
        const newline = tail.indexOf(10);
        writeFileSync(path, newline < 0 ? "" : tail.subarray(newline + 1));
    }
    appendFileSync(path, line, {mode: 0o600});
}

/**
 * 追加管理器生成的固定字段记录
 * @param path 日志路径
 * @param record 已脱敏的事件记录
 * @param maxBytes 文件字节上限
 */
export function appendBrowserLog(path: string, record: Record<string, unknown>, maxBytes = 2 * 1024 * 1024): void {
    appendLine(path, `${JSON.stringify(record)}\n`, maxBytes);
}

/**
 * 追加守护进程诊断消息
 * @param path 日志路径
 * @param message 受控诊断消息
 * @param options 大小上限和时钟
 */
export function appendBrowserRuntimeLog(
    path: string,
    message: string,
    options: {maxBytes?: number; now?: () => Date} = {},
): void {
    appendLine(path, `[${(options.now?.() ?? new Date()).toISOString()}] ${message}\n`, options.maxBytes ?? 1_000_000);
}
