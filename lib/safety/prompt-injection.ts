/**
 * @fileoverview 检测文本中的指令注入片段，打断回放内容中的指令边界
 */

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
 * 将读出的决定文本限制为普通数据
 * @param text 决定日志中的原始文本
 * @returns 已打断指令边界的文本
 */
export function datamark(text: string): string {
    const zeroWidthSpace = "\u200b";
    return text
        .replace(/[\x00-\x1f\x7f\x85]|\p{Zl}|\p{Zp}/gu, " ")
        .replace(/`{3,}/g, "'''")
        .replace(/-{3,}/g, "—")
        .replace(/<\|/g, `<${zeroWidthSpace}|`)
        .replace(/\|>/g, `|${zeroWidthSpace}>`)
        .replace(/<(\/?)(system|user|assistant|tool)>/gi, `<${zeroWidthSpace}$1$2>`)
        .replace(/\b(human|assistant|system|user)(\s*):/gi, `$1${zeroWidthSpace}$2:`);
}
