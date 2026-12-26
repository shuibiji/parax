/*
 * @fileoverview 验证决定日志敏感信息扫描的固定模式和规范化合同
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
    test("keeps the fixed 41-pattern severity distribution", () => {
        expect(SENSITIVE_PATTERNS).toHaveLength(41);
        expect(SENSITIVE_PATTERNS.filter((pattern) => pattern.tier === "HIGH")).toHaveLength(24);
        expect(SENSITIVE_PATTERNS.filter((pattern) => pattern.tier === "MEDIUM")).toHaveLength(15);
        expect(SENSITIVE_PATTERNS.filter((pattern) => pattern.tier === "LOW")).toHaveLength(2);
        expect(new Set(SENSITIVE_PATTERNS.map((pattern) => pattern.id)).size).toBe(41);
    });

    test("filters placeholders before validating credentials", () => {
        for (const [id, value] of [
            ["google.oauth_client_secret", `GOCSPX-${"a".repeat(20)}`],
            ["telegram.bot_token", `123456:A${"b".repeat(34)}`],
            ["env.kv", "API_KEY=0123456789abcdefghij"],
            ["auth.bearer", "Authorization: Bearer 0123456789abcdefghij"],
        ] as const) {
            expect(scanSensitive(value).findings.map(item => item.id)).toContain(id);
            expect(scanSensitive(`${value.slice(0, -7)}example`).findings).toEqual([]);
        }
    });

    test("separates an AWS assignment from the key without shifting its column", () => {
        const result = scanSensitive(`AWS_SECRET_ACCESS_KEY=${"abcdefghij".repeat(4)}`);
        expect(result.findings).toContainEqual(expect.objectContaining({id: "aws.secret_key", tier: "HIGH", column: 23}));
    });

    test("matches exactly 40 AWS secret characters including punctuation at either end", () => {
        for (const edge of ["/", "+", "="]) {
            const key = `${edge}${"A".repeat(38)}${edge}`;
            const result = scanSensitive(`AWS_SECRET_ACCESS_KEY: ${key}`);
            expect(result.findings.map(item => item.id)).toContain("aws.secret_key");
            expect(scanSensitive(`AWS_SECRET_ACCESS_KEY: ${edge}${"A".repeat(40)}`).counts.HIGH).toBe(0);
        }
    });
});

describe("sensitive scan normalization", () => {
    test("orders findings by original UTF-16 offset and counts only LF as a line break", () => {
        const input = `😀\r /home/alice/work\r\n😀 AWS_SECRET_ACCESS_KEY=${"abcdefghij".repeat(4)}\n /home/bob/work`;
        expect(scanSensitive(input).findings).toEqual([
            {id: "internal.user_path", tier: "LOW", line: 1, column: 5, preview: "/hom********…"},
            {id: "aws.secret_key", tier: "HIGH", line: 2, column: 26, preview: "abcd********…"},
            {id: "internal.user_path", tier: "LOW", line: 3, column: 2, preview: "/hom********…"},
        ]);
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

    test("allows known email identities and preserves low findings", () => {
        const result = scanSensitive([
            "decision-fixture@example.com",
            "noreply@service.test",
            "/home/alice/.local/state",
        ].join("\n"));

        expect(result.counts).toEqual({HIGH: 0, MEDIUM: 0, LOW: 1});
        expect(result.findings[0]?.id).toBe("internal.user_path");
    });

    test("fails closed above one MiB without retaining a preview", () => {
        const result = scanSensitive("x".repeat(1024 * 1024 + 1));

        expect(result.oversize).toBe(true);
        expect(result.counts).toEqual({HIGH: 1, MEDIUM: 0, LOW: 0});
        expect(result.findings).toEqual([{
            id: "scanner.input_too_large",
            tier: "HIGH",
            line: 1,
            column: 1,
            preview: "",
        }]);
    });
});
