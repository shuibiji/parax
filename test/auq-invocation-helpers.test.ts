/**
 * @fileoverview 验证提问工具记录的扁平化结果保留完整选项信息
 */
import {describe, expect, test} from "bun:test";
import {flattenAuqToolRecord} from "./helpers/auq-capture.ts";

describe("AskUserQuestion tool record", () => {
    test("flattening preserves the question, header, labels, and descriptions", () => {
        const text = flattenAuqToolRecord({questions: [{
            question: "选哪种缓存？",
            header: "Cache",
            options: [
                {label: "内存 (recommended)", description: "改动最小"},
                {label: "落盘", description: "重启不丢"},
            ],
        }]});

        expect(text).toContain("选哪种缓存？");
        expect(text).toContain("Cache");
        expect(text).toContain("内存 (recommended)");
        expect(text).toContain("改动最小");
        expect(text).toContain("落盘");
        expect(text).toContain("重启不丢");
    });
});
