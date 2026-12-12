/**
 * @fileoverview 展开主目录路径、原子写入 JSON 并检查文本中的指令注入
 */

import {homedir} from "node:os";
import {writeFileAtomic} from "./file-transaction.ts";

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
