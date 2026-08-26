/**
 * @fileoverview 管理浏览器日志的追加写入与大小限制
 */

import {appendFileSync, chmodSync, mkdirSync, readFileSync, statSync, writeFileSync} from "node:fs";
import {dirname} from "node:path";

// 浏览器日志默认保留两兆字节
export const DEFAULT_BROWSER_LOG_BYTES = 2 * 1024 * 1024;

/**
 * 追加并裁剪浏览器日志
 * @param path 日志文件路径
 * @param value 需要序列化的日志内容
 * @param maxBytes 日志文件允许的最大字节数
 */
export function appendBrowserLog(
    path: string,
    value: unknown,
    maxBytes = DEFAULT_BROWSER_LOG_BYTES,
): void {
    const line = `${JSON.stringify(value)}\n`;
    if (Buffer.byteLength(line) > maxBytes) {
        throw new Error("Browser log entry exceeds the size limit");
    }
    const parent = dirname(path);
    mkdirSync(parent, {recursive: true, mode: 0o700});
    chmodSync(parent, 0o700);
    appendFileSync(path, line, {mode: 0o600});
    chmodSync(path, 0o600);
    if (statSync(path).size <= maxBytes) {
        return;
    }

    const lines = readFileSync(path, "utf8").trimEnd().split("\n");
    const kept: string[] = [];
    let bytes = 0;
    for (let index = lines.length - 1; index >= 0; index--) {
        const candidate = `${lines[index]}\n`;
        const candidateBytes = Buffer.byteLength(candidate);
        if (bytes + candidateBytes > maxBytes) {
            break;
        }
        kept.unshift(candidate);
        bytes += candidateBytes;
    }
    writeFileSync(path, kept.join(""), {mode: 0o600});
    chmodSync(path, 0o600);
}
