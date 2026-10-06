#!/usr/bin/env bun
/**
 * @fileoverview 验证 Autoplan 评审记录使用闭合的类型化输入
 */

import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "autoplan", "SKILL.md.tmpl");

/**
 * 读取并压缩文档空白
 * @param path 文档路径
 * @returns 便于核对顺序的正文
 */
function compact(path: string): string {
    return readFileSync(path, "utf8").replace(/\s+/g, " ");
}

describe("Autoplan typed artifact consumption", () => {
    test("declares one closed semantic Review Ledger input", () => {
        const text = compact(TEMPLATE);
        expect(text).toContain('"planReview": { "status": "clean", "unresolved": 0, "issuesFound": 0 }');
        expect(text).toContain('"planReviewVoice": { "status": "clean", "source": "unavailable", "consensusConfirmed": 0, "consensusDisagree": 0 }');
        expect(text).toContain('"designReview": null');
        expect(text).toContain('"engineeringReview": { "status": "clean", "unresolved": 0, "issuesFound": 0, "criticalGaps": 0, "mode": "FULL_REVIEW" }');
        expect(text).toContain('"engineeringReviewVoice": { "status": "clean", "source": "unavailable", "consensusConfirmed": 0, "consensusDisagree": 0 }');
        expect(text).toContain("do not add `type`, `plan`, `via`, `ts`, `commit`");
        expect(text).toContain("one invalid phase leaves the ledger unchanged");
    });
});
