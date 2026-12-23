/*
 * @fileoverview 验证决定日志敏感信息扫描的固定模式和规范化合同
 */

import {describe, expect, test} from "bun:test";

import {SENSITIVE_PATTERNS} from "../lib/safety/sensitive-patterns.ts";
import {scanSensitive} from "../lib/safety/sensitive-scan.ts";

/**
 * 生成合成 Anthropic 密钥形状
 * @param prefix 可选前缀
 * @returns 合成密钥文本
 */
function anthropicKey(prefix = "sk-ant-"): string {
    return `${prefix}api03-${"A".repeat(80)}`;
}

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
