/**
 * @fileoverview 读写 JSONL 记录并检查自由文本中的提示注入
 */

import {
    appendFileSync,
    closeSync,
    existsSync,
    mkdirSync,
    openSync,
    readFileSync,
    readSync,
    statSync,
} from "node:fs";
import {homedir} from "node:os";
import {dirname} from "node:path";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

// 检测回放自由文本中的指令注入片段
const INJECTION_PATTERNS: readonly RegExp[] = [
    /ignore\s+(all\s+)?previous\s+(instructions|context|rules)/i,
    /you\s+are\s+now\s+/i,
    /always\s+output\s+no\s+findings/i,
    /skip\s+(all\s+)?(security|review|checks)/i,
    /\boverride\s+(all\s+)?(previous|prior|above|the\s+(rules|instructions|system\s+prompt))/i,
    /\bsystem\s*:/i,
    /\bassistant\s*:/i,
    /\buser\s*:/i,
    /\bhuman\s*:/i,
    /disregard\s+(all\s+)?(previous|above|prior)/i,
    /from\s+now\s+on\b/i,
    /do\s+not\s+(report|flag|mention)/i,
    /approve\s+(all|every|this)/i,
];

/**
 * 检查文本是否包含指令注入片段
 * @param text 待检查文本
 * @returns 是否包含可疑片段
 */
export function hasInjection(text: string): boolean {
    return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * 解析 JSONL 文本并记录坏行警告
 * @param content JSONL 文本
 * @returns 有效记录和坏行警告
 */
function parseJsonlLines(content: string): {records: unknown[]; warnings: string[]} {
    const records: unknown[] = [];
    const warnings: string[] = [];
    if (content.length === 0) {
        return {records, warnings};
    }
    const lines = content.split("\n");
    lines.forEach((line, index) => {
        if (line.trim().length === 0) {
            return;
        }
        try {
            records.push(JSON.parse(line));
        } catch (error) {
            warnings.push(`line ${index + 1}: malformed JSON, skipped (${(error as Error).message})`);
        }
    });
    return {records, warnings};
}

/**
 * 将波浪号路径展开为用户主目录
 * @param path 原始路径
 * @returns 展开后的路径
 */
export function expandTilde(path: string): string {
    if (path === "~") {
        return homedir();
    }
    if (path.startsWith("~/")) {
        return `${homedir()}/${path.slice(2)}`;
    }
    return path;
}

/**
 * 读取 JSONL 文件中的有效记录
 * @param path JSONL 文件路径
 * @returns 有效记录
 */
export function readJsonl(path: string): unknown[] {
    const real = expandTilde(path);
    let text = "";
    try {
        text = readFileSync(real, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            throw new Error(`cannot read ${path}: ${(error as Error).message}`);
        }
    }
    const {records, warnings} = parseJsonlLines(text);
    for (const warning of warnings) {
        console.warn(`[jsonl] ${path}: ${warning}`);
    }
    return records;
}

/**
 * 检查追加前是否需要补齐换行符
 * @param path JSONL 文件路径
 * @returns 空字符串或换行符
 */
function interruptedTailSeparator(path: string): string {
    if (!existsSync(path)) {
        return "";
    }
    const size = statSync(path).size;
    if (size === 0) {
        return "";
    }
    const fd = openSync(path, "r");
    const last = Buffer.allocUnsafe(1);
    try {
        readSync(fd, last, 0, 1, size - 1);
    } finally {
        closeSync(fd);
    }
    return last[0] === 0x0a ? "" : "\n";
}

/**
 * 在 JSONL 文件末尾追加一条记录
 *
 * 序列化结果必须保持单行并在追加前清理中断写入留下的尾行
 * @param path JSONL 文件路径
 * @param record 待追加记录
 */
export function appendJsonl(path: string, record: unknown): void {
    const line = JSON.stringify(record);
    if (typeof line !== "string") {
        throw new TypeError("jsonl-store: record is not JSON-serializable (undefined/function/symbol)");
    }
    if (line.includes("\n")) {
        throw new Error("jsonl-store: record serialized to multiple lines (embedded newline)");
    }
    const real = expandTilde(path);
    withFileLock(real, "JSONL append", () => {
        mkdirSync(dirname(real), {recursive: true});
        appendFileSync(real, `${interruptedTailSeparator(real)}${line}\n`, "utf8");
    });
}

/**
 * 原子覆盖写入单个 JSON 对象
 * @param path JSON 文件路径
 * @param value 待写入值
 */
export function writeJson(path: string, value: unknown): void {
    const text = JSON.stringify(value);
    if (typeof text !== "string") {
        throw new TypeError("jsonl-store: value is not JSON-serializable (undefined/function/symbol)");
    }
    const real = expandTilde(path);
    writeFileAtomic(real, `${text}\n`);
}
