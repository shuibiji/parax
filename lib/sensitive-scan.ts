/*
 * @fileoverview 扫描决定日志输入中的敏感信息并返回脱敏结果
 */

import {
    SENSITIVE_PATTERNS,
    isPlaceholderSpan,
    type SensitiveTier,
} from "./redact-patterns.ts";

export interface SensitiveFinding {
    id: string;
    tier: SensitiveTier;
    line: number;
    column: number;
    preview: string;
}

export interface SensitiveScanResult {
    findings: SensitiveFinding[];
    counts: Record<SensitiveTier, number>;
    oversize: boolean;
}

const DEFAULT_MAX_BYTES = 1024 * 1024;
const ZERO_WIDTH = /[​‌‍⁠﻿]/;
const HTML_ENTITIES: Readonly<Record<string, string>> = {
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": "\"",
    "&#39;": "'",
    "&apos;": "'",
};
const EMAIL_DOMAINS = [/@example\.(com|org|net)$/i, /@example\.[a-z]{2,}$/i];
const EMAIL_LOCAL_PARTS = [/^noreply@/i, /^no-reply@/i, /^donotreply@/i];

/**
 * 规范化文本并保留原始字符位置
 * @param input 原始文本
 * @returns 规范化文本和位置映射
 */
function normalize(input: string): {text: string; positions: number[]} {
    const output: string[] = [];
    const positions: number[] = [];
    let index = 0;
    while (index < input.length) {
        const entity = Object.keys(HTML_ENTITIES).find((key) => input.startsWith(key, index));
        if (entity) {
            for (const character of HTML_ENTITIES[entity]!) {
                output.push(character);
                positions.push(index);
            }
            index += entity.length;
            continue;
        }
        const character = input[index]!;
        if (!ZERO_WIDTH.test(character)) {
            for (const normalized of character.normalize("NFKC")) {
                output.push(normalized);
                positions.push(index);
            }
        }
        index++;
    }
    positions.push(input.length);
    return {text: output.join(""), positions};
}

/**
 * 生成不会还原原文的掩码预览
 * @param span 匹配内容
 * @returns 掩码预览
 */
function maskPreview(span: string): string {
    const visible = span.slice(0, 4);
    const masked = span.length > 4 ? "*".repeat(Math.min(span.length - 4, 8)) : "";
    return `${visible}${masked}${span.length > 12 ? "…" : ""}`;
}

/**
 * 计算原始位置对应的行列
 * @param input 原始文本
 * @param offset 字符位置
 * @returns 一起始行列
 */
function lineAndColumn(input: string, offset: number): {line: number; column: number} {
    let line = 1;
    let column = 1;
    for (let index = 0; index < offset && index < input.length; index++) {
        if (input[index] === "\n") {
            line++;
            column = 1;
        } else {
            column++;
        }
    }
    return {line, column};
}

/**
 * 检查附近窗口是否存在配套内容
 * @param text 规范化文本
 * @param start 匹配开始位置
 * @param end 匹配结束位置
 * @param pattern 配套模式
 * @param window 窗口大小
 * @returns 是否存在配套内容
 */
function hasNear(
    text: string,
    start: number,
    end: number,
    pattern: RegExp,
    window: number,
): boolean {
    const slice = text.slice(Math.max(0, start - window), Math.min(text.length, end + window));
    return new RegExp(pattern.source, pattern.flags.replaceAll("g", "")).test(slice);
}

/**
 * 判断邮箱是否属于允许范围
 * @param email 匹配到的邮箱
 * @returns 是否允许记录
 */
function emailAllowed(email: string): boolean {
    return EMAIL_DOMAINS.some((pattern) => pattern.test(email))
        || EMAIL_LOCAL_PARTS.some((pattern) => pattern.test(email));
}

/**
 * 补齐全局和多行正则标志
 * @param flags 原始标志
 * @returns 扫描使用的标志
 */
function scanFlags(flags: string): string {
    let result = flags;
    if (!result.includes("g")) {
        result += "g";
    }
    if (!result.includes("m")) {
        result += "m";
    }
    return result;
}

/**
 * 扫描决定日志文本中的敏感信息
 * @param input 待扫描文本
 * @returns 敏感信息结果
 */
export function scanSensitive(input: string): SensitiveScanResult {
    const maxBytes = DEFAULT_MAX_BYTES;
    if (Buffer.byteLength(input, "utf8") > maxBytes) {
        return {
            findings: [{
                id: "scanner.input_too_large",
                tier: "HIGH",
                line: 1,
                column: 1,
                preview: "",
            }],
            counts: {HIGH: 1, MEDIUM: 0, LOW: 0},
            oversize: true,
        };
    }

    const {text, positions} = normalize(input);
    const seen = new Set<string>();
    const findings: SensitiveFinding[] = [];
    for (const pattern of SENSITIVE_PATTERNS) {
        const regex = new RegExp(pattern.regex.source, scanFlags(pattern.regex.flags));
        let match: RegExpExecArray | null;
        while ((match = regex.exec(text)) !== null) {
            if (match.index === regex.lastIndex) {
                regex.lastIndex++;
            }
            const span = match[1] ?? match[0];
            const relative = match[1] === undefined ? 0 : Math.max(0, match[0].indexOf(match[1]));
            const normalizedOffset = match.index + relative;
            if (isPlaceholderSpan(span)) {
                continue;
            }
            if (pattern.validate && !pattern.validate(span, match)) {
                continue;
            }
            if (
                pattern.nearRegex
                && !hasNear(
                    text,
                    match.index,
                    match.index + match[0].length,
                    pattern.nearRegex,
                    pattern.nearWindow ?? 100,
                )
            ) {
                continue;
            }
            if (pattern.id === "pii.email" && emailAllowed(span)) {
                continue;
            }
            const originalOffset = positions[Math.min(normalizedOffset, positions.length - 1)] ?? 0;
            const key = `${pattern.id}:${originalOffset}`;
            if (seen.has(key)) {
                continue;
            }
            seen.add(key);
            findings.push({
                id: pattern.id,
                tier: pattern.tier,
                ...lineAndColumn(input, originalOffset),
                preview: maskPreview(span),
            });
        }
    }
    findings.sort((left, right) =>
        left.line - right.line
        || left.column - right.column
        || left.id.localeCompare(right.id)
    );
    const counts = {HIGH: 0, MEDIUM: 0, LOW: 0};
    for (const finding of findings) {
        counts[finding.tier]++;
    }
    return {findings, counts, oversize: false};
}
