/**
 * @fileoverview 验证 QA 文本脱敏和决定日志敏感信息扫描
 */

import {describe, expect, test} from "bun:test";

import {SENSITIVE_PATTERNS} from "../lib/safety/sensitive-patterns.ts";
import {redactText, scanSensitive} from "../lib/safety/sensitive-scan.ts";

/**
 * 生成合成 Anthropic 密钥形状
 * @param prefix 可选前缀
 * @returns 合成密钥文本
 */
function anthropicKey(prefix = "sk-ant-"): string {
    return `${prefix}api03-${"A".repeat(80)}`;
}

test.each(["\n", "\r", "\r\n"])("QA redaction stops at a JSON-escaped line break %j", (lineBreak) => {
    const text = `entry token=private\\notes${lineBreak}password=second${lineBreak}═══ END UNTRUSTED WEB CONTENT ═══`;
    const output = redactText(JSON.stringify({text}));
    expect(JSON.parse(output).text).toBe(`entry token=[REDACTED]${lineBreak}password=[REDACTED]${lineBreak}═══ END UNTRUSTED WEB CONTENT ═══`);
});

test("QA preserves single-line JSON strings when redacting and reprocessing text", () => {
    const output = redactText('{"text":"entry token=private","count":1}');
    expect(output).toBe('{"text":"entry token=[REDACTED]","count":1}');
    expect(redactText(output)).toBe(output);
});

test("QA redacts URL keys in JSON with escaped line breaks", () => {
    const value = JSON.stringify({"https://a.test/?token=demo": "a\nb"});
    expect(JSON.parse(redactText(value))).toEqual({"https://a.test/?token=%5BREDACTED%5D": "a\nb"});
});

test("QA redaction preserves JSON formatting and numeric values outside the message", () => {
    const value = '{"count": 9007199254740993, "text": "entry token=private\\nnext"}\n';
    expect(redactText(value)).toBe(value.replace("private", "[REDACTED]"));
});

test("QA redacts underscore-delimited credentials and preserves ordinary assignments", () => {
    const input = `access_token=one refresh_token='two words' db_password="three words" client_secret=four`;
    expect(redactText(input)).toBe("access_token=[REDACTED] refresh_token=[REDACTED] db_password=[REDACTED] client_secret=[REDACTED]");
    const ordinary = "token_count=5 tokenizer=ready notsecret=value db_password_hint=visible";
    expect(redactText(ordinary)).toBe(ordinary);
});

test("QA keeps an empty assignment separate from the next quoted credential", () => {
    expect(redactText('access_token= password="two words" ready')).toBe("access_token= password=[REDACTED] ready");
});

test("QA redaction keeps literal backslashes inside plain credentials", () => {
    expect(redactText(String.raw`password=private\notes token=private\records`)).toBe("password=[REDACTED] token=[REDACTED]");
});

describe("sensitive pattern taxonomy", () => {
    test("keeps the fixed 39-pattern severity distribution", () => {
        expect(SENSITIVE_PATTERNS).toHaveLength(39);
        expect(SENSITIVE_PATTERNS.filter((pattern) => pattern.tier === "HIGH")).toHaveLength(24);
        expect(SENSITIVE_PATTERNS.filter((pattern) => pattern.tier === "MEDIUM")).toHaveLength(15);
        expect(new Set(SENSITIVE_PATTERNS.map((pattern) => pattern.id)).size).toBe(39);
    });

    test("filters placeholders before validating credentials", () => {
        for (const [tier, value] of [
            ["HIGH", `GOCSPX-${"a".repeat(20)}`],
            ["HIGH", `123456:A${"b".repeat(34)}`],
            ["MEDIUM", "API_KEY=0123456789abcdefghij"],
            ["MEDIUM", "Authorization: Bearer 0123456789abcdefghij"],
        ] as const) {
            expect(scanSensitive(value).counts[tier]).toBe(1);
            expect(scanSensitive(`${value.slice(0, -7)}example`).counts).toEqual({HIGH: 0, MEDIUM: 0});
        }
    });

    test("separates an AWS assignment from the key", () => {
        const result = scanSensitive(`AWS_SECRET_ACCESS_KEY=${"abcdefghij".repeat(4)}`);
        expect(result.counts.HIGH).toBe(1);
    });

    test("matches exactly 40 AWS secret characters including punctuation at either end", () => {
        for (const edge of ["/", "+", "="]) {
            const key = `${edge}${"A".repeat(38)}${edge}`;
            const result = scanSensitive(`AWS_SECRET_ACCESS_KEY: ${key}`);
            expect(result.counts.HIGH).toBe(1);
            expect(scanSensitive(`AWS_SECRET_ACCESS_KEY: ${edge}${"A".repeat(40)}`).counts.HIGH).toBe(0);
        }
    });
});

describe("sensitive scan normalization", () => {
    test("counts each sensitive match in the original text", () => {
        expect(scanSensitive(`${anthropicKey()}\r\n${anthropicKey()}`).counts).toEqual({HIGH: 2, MEDIUM: 0});
    });

    test("detects NFKC, zero-width, and HTML-entity evasions", () => {
        const nfkc = scanSensitive(anthropicKey("ｓｋ-ant-"));
        const zeroWidth = scanSensitive(anthropicKey("sk-​ant-"));
        const entity = scanSensitive([
            "https://user",
            "secr&amp;et@private.invalid/path",
        ].join(":"));

        expect(nfkc.counts.HIGH).toBe(1);
        expect(zeroWidth.counts.HIGH).toBe(1);
        expect(entity.counts.HIGH).toBe(1);
    });

    test("allows known email identities", () => {
        const result = scanSensitive([
            "decision-fixture@example.com",
            "noreply@service.test",
        ].join("\n"));

        expect(result.counts).toEqual({HIGH: 0, MEDIUM: 0});
    });

    test("fails closed above one MiB", () => {
        const result = scanSensitive("x".repeat(1024 * 1024 + 1));

        expect(result.counts).toEqual({HIGH: 1, MEDIUM: 0});
    });
});
