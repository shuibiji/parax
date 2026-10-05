/**
 * @fileoverview 验证模型名解析成构建使用的模型族
 */
import {describe, expect, test} from "bun:test";

import {ALL_MODEL_NAMES, resolveModel} from "../scripts/models.ts";

describe("resolveModel", () => {
    test("returns every family name unchanged", () => {
        for (const name of ALL_MODEL_NAMES) {
            expect(resolveModel(name)).toBe(name);
        }
    });

    test("trims surrounding whitespace before matching", () => {
        expect(resolveModel("  claude  ")).toBe("claude");
    });

    test("maps versioned model ids to their family", () => {
        expect(resolveModel("gpt-5.4-mini")).toBe("gpt-5.4");
        expect(resolveModel("gpt-4o")).toBe("gpt");
        expect(resolveModel("o3")).toBe("o-series");
        expect(resolveModel("o4-mini")).toBe("o-series");
        expect(resolveModel("claude-opus-4-7-20260101")).toBe("opus-4-7");
        expect(resolveModel("claude-sonnet-4")).toBe("claude");
        expect(resolveModel("gemini-2.5-pro")).toBe("gemini");
    });

    test("checks the more specific family before the general one", () => {
        expect(resolveModel("gpt-5.4")).toBe("gpt-5.4");
        expect(resolveModel("claude-opus-4-7")).toBe("opus-4-7");
    });

    test("rejects empty and unknown names", () => {
        expect(resolveModel("")).toBeNull();
        expect(resolveModel("   ")).toBeNull();
        expect(resolveModel("llama-3")).toBeNull();
        expect(resolveModel("gpt5")).toBeNull();
    });
});
