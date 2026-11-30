/**
 * @fileoverview 验证完整度规则覆盖约定范围，评分留给提问格式
 */
import {describe, expect, test} from "bun:test";
import {genCompleteness} from "../scripts/resolvers/preamble/gen-completeness.ts";

describe("genCompleteness", () => {
    test("covers confirmed behavior and its tests without speculative or out-of-scope work", () => {
        expect(genCompleteness()).toBe(`## Completeness

Use the simplest solution that covers every confirmed behavior, edge case, and error path within the agreed scope, and test them all. Skip checks and fallbacks for imagined failures. Report out-of-scope work, such as a rewrite or migration, without implementing it.`);
    });
});
