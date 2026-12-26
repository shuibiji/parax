/**
 * @fileoverview 扫描敏感信息，统一遮蔽文本和网址中的凭据
 */

import {
    SENSITIVE_PATTERNS,
    isPlaceholderSpan,
    type SensitiveTier,
} from "./sensitive-patterns.ts";

interface SensitiveFinding {
    id: string;
    tier: SensitiveTier;
    line: number;
    column: number;
    preview: string;
}

interface SensitiveScanResult {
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

// 通用敏感字段名格式
const SENSITIVE_KEY = new RegExp(
    "(?:^|[-_])(?:authorization|cookie|credentials?|password|secret|session|signature|token"
    + "|api[-_]?key|private[-_]?key)(?:$|[-_])",
    "i",
);
// 授权码类敏感字段名格式
const SENSITIVE_CODE_KEY = /^(?:code|auth[-_]?code|authorization[-_]?code|oauth[-_]?code)$/i;
// 网址参数和普通赋值共用的引号值
const QUOTED_VALUE = String.raw`"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'`;
// 只匹配完整参数，避免把网址外侧的 JSON 引号当成参数值
const QUOTED_PARAM = new RegExp(String.raw`[?&#][^?&#=\s"'<>]+=(?:${QUOTED_VALUE})(?!\w)`, "g");

// 网址内部的撇号属于路径，句末或标点前的单引号留在正文中
const URL_BODY = String.raw`(?:[^\s/?#]*@)?(?:${QUOTED_PARAM.source}|'(?=[^\s'"<>,.;:)!])|[^\s'"<>])+`;
// 页面说明只处理 HTTP 地址，保留包在网址外面的括号
const PAGE_URL = `https?://${URL_BODY}`;
const DESCRIPTION_URLS = new RegExp(String.raw`\((${PAGE_URL})\)(?=[\s,.;:!?]|$)|${PAGE_URL}`, "gi");

/**
 * 完整匹配网址、请求头和凭据，浏览器日志中的裸值可包含 & 和 #
 * @param browser 是否匹配浏览器日志
 */
function credentialFields(browser: boolean): RegExp {
    const bare = browser ? String.raw`[^\s,;]+` : String.raw`[^\s,;&#]+`;
    const prefix = browser ? "" : String.raw`(?:\w*_)?`;
    const name = String.raw`(?:Bearer[ \t]+)?${prefix}(?:authorization|cookie|password|secret|session|token|api[-_]?key|private[-_]?key)`;
    // 空赋值后紧跟另一项凭据时，留给下一次匹配处理
    const boundary = browser ? "" : String.raw`(?![ \t]+${name}[ \t]*[:=])`;
    return new RegExp(
        String.raw`\b[a-z][a-z0-9+.-]*://${URL_BODY}`
        + String.raw`|\b((?:set-)?cookie|authorization)[ \t]*:[^\r\n]*`
        + (browser ? "|" : "|\\b")
        + String.raw`(${name})\b[ \t]*[:=]${boundary}[ \t]*(?:(?:Bearer|Basic)[ \t]+)?`
        + String.raw`(?:${QUOTED_VALUE}|${bare})`
        + String.raw`|\b(Bearer)[ \t]+[A-Za-z0-9._~+/-]+=*`,
        "gi",
    );
}

const QA_FIELDS = credentialFields(false);
// 逐个处理完整的 JSON 字符串，截断处的剩余文本仍走普通字段规则
const QA_JSON_FIELDS = new RegExp(String.raw`"(?:\\.|[^"\\])*"|${QA_FIELDS.source}`, "gi");
const BROWSER_FIELDS = credentialFields(true);
// 浏览器地址中的授权参数也可能带业务前后缀
const SENSITIVE_QUERY_KEY = /auth|code|credential|key|password|secret|session|signature|token/i;
type UrlSource = "browser" | "qa" | "log" | "description";

/**
 * 判断字段名是否表示敏感信息
 * @param value 字段名
 * @returns 字段是否敏感
 */
export function sensitiveKey(value: string): boolean {
    const normalized = value.replace(/([a-z0-9])([A-Z])/g, "$1_$2");
    return SENSITIVE_KEY.test(normalized) || SENSITIVE_CODE_KEY.test(normalized);
}

/**
 * 隐去文本中的敏感字段值
 * @param value 原始文本
 * @param key 文本所属字段名
 * @param source 区分 QA 正文、浏览器日志和设计页面说明
 * @returns 脱敏后的文本
 */
export function redactText(value: string, key = "", source: "qa" | "log" | "description" = "qa"): string {
    if (source === "description") {
        return value.replace(DESCRIPTION_URLS, (match, enclosed) =>
            enclosed ? `(${redactUrl(enclosed, source)})` : redactUrl(match, source));
    }
    if (sensitiveKey(key)) {
        return "[REDACTED]";
    }
    const result = value.replace(/("([\w-]+)"\s*:\s*)"(?:\\.|[^"\\])*(?:"|$)/g,
        (field, prefix: string, name: string) => sensitiveKey(name) ? `${prefix}"[REDACTED]"` : field,
    );
    let fields = source === "log" ? BROWSER_FIELDS : QA_FIELDS;
    if (source === "qa" && /^\s*[[{]/.test(result)) {
        fields = QA_JSON_FIELDS;
    }
    return result.replace(fields, (address, header: string | undefined, field: string | undefined, bearer: string | undefined) => {
        if (address.startsWith('"')) {
            let text: string;
            try {
                text = JSON.parse(address);
            } catch {
                return redactText(address);
            }
            const redacted = redactText(text);
            return redacted === text ? address : JSON.stringify(redacted);
        }
        if (header || field) {
            return `${header ?? field}=[REDACTED]`;
        }
        return bearer ? "Bearer [REDACTED]" : redactUrl(address, source);
    });
}

/**
 * 遮蔽查询参数和片段中的敏感值，返回是否替换过参数
 * @param params 网址参数
 * @param mode 网址来源
 */
function redactParams(params: URLSearchParams, mode: UrlSource): boolean {
    let changed = false;
    for (const key of [...params.keys()]) {
        const sensitive = mode === "qa" ? sensitiveKey(key)
            : SENSITIVE_QUERY_KEY.test(key) || (mode === "log" && /cookie$/i.test(key));
        if (sensitive) {
            params.set(key, "[REDACTED]");
            changed = true;
        }
    }
    return changed;
}

/**
 * 遮蔽网址中的凭据，保留单页应用的路由前缀
 * @param value 原始网址
 * @param mode 浏览器返回规范地址，正文保留原拼写，页面说明移除用户信息
 */
export function redactUrl(value: string, mode: UrlSource = "browser"): string {
    // 引号内的 & 和 # 属于参数值，解析网址时保留它们的位置
    const url = URL.parse(value.replace(QUOTED_PARAM, part => part[0] + part.slice(1).replace(/[&#]/g, encodeURIComponent)));
    if (!url) {
        return mode === "browser" ? redactText(value, "", "log") : value;
    }
    const original = url.href;
    if (url.username) {
        url.username = mode === "description" ? "" : "[REDACTED]";
    }
    if (url.password) {
        url.password = mode === "description" ? "" : "[REDACTED]";
    }
    redactParams(url.searchParams, mode);
    const hash = url.hash.slice(1);
    const route = /^\/[^?]*\??/.exec(hash)?.[0] ?? "";
    const fragment = new URLSearchParams(hash.slice(route.length));
    if (redactParams(fragment, mode)) {
        url.hash = route + fragment.toString();
    }
    return mode !== "browser" && url.href === original ? value : url.href;
}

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
 * 扫描文本中的敏感信息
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
    const hits: Array<{id: string; tier: SensitiveTier; offset: number; preview: string}> = [];
    for (const pattern of SENSITIVE_PATTERNS) {
        const regex = new RegExp(pattern.regex.source, scanFlags(pattern.regex.flags));
        // 等号也能出现在密钥中，仅把 AWS 字段的赋值符换成等长空格
        const source = pattern.id === "aws.secret_key"
            ? text.replace(new RegExp(`(${pattern.nearRegex!.source}[ \t]*)=`, "gi"), "$1 ")
            : text;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(source)) !== null) {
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
            hits.push({
                id: pattern.id,
                tier: pattern.tier,
                offset: originalOffset,
                preview: maskPreview(span),
            });
        }
    }
    hits.sort((left, right) => left.offset - right.offset || left.id.localeCompare(right.id));
    const counts = {HIGH: 0, MEDIUM: 0, LOW: 0};
    const findings: SensitiveFinding[] = [];
    let cursor = 0;
    let line = 1;
    let lineStart = 0;
    // 按原文的 UTF-16 偏移向前推进，只有 LF 换行
    for (const {id, tier, offset, preview} of hits) {
        while (cursor < offset) {
            if (input[cursor] === "\n") {
                line++;
                lineStart = cursor + 1;
            }
            cursor++;
        }
        findings.push({id, tier, line, column: offset - lineStart + 1, preview});
        counts[tier]++;
    }
    return {findings, counts, oversize: false};
}
