/**
 * @fileoverview 验证模型名归到哪个模型类别
 */
import {describe, expect, test} from "bun:test";

import {ALL_MODEL_NAMES, resolveModel} from "../scripts/models.ts";

describe("resolveModel", () => {
    test("knows exactly the eleven contract categories and returns each name unchanged", () => {
        expect<string[]>([...ALL_MODEL_NAMES].sort()).toEqual([
            "claude", "opus-4-7", "fable-5", "opus-4-8", "sonnet-5", "gpt", "gpt-5.4", "gpt-5.6-sol", "gpt-6-astra", "gemini", "o-series",
        ].sort());
        for (const name of ALL_MODEL_NAMES) {
            expect(resolveModel(name)).toBe(name);
        }
    });

    test("trims surrounding whitespace before matching", () => {
        expect(resolveModel("  claude\t\n")).toBe("claude");
    });

    test("maps versioned model ids to their category", () => {
        expect(resolveModel("gpt-5.4-mini")).toBe("gpt-5.4");
        expect(resolveModel("gpt-4o")).toBe("gpt");
        expect(resolveModel("o3")).toBe("o-series");
        expect(resolveModel("o4-mini")).toBe("o-series");
        expect(resolveModel("claude-opus-4-7-20260101")).toBe("opus-4-7");
        expect(resolveModel("claude-fable-5-1")).toBe("fable-5");
        expect(resolveModel("claude-opus-4-8-preview")).toBe("opus-4-8");
        expect(resolveModel("claude-sonnet-5-5")).toBe("sonnet-5");
        expect(resolveModel("claude-sonnet-4-5")).toBe("claude");
        expect(resolveModel("gemini-2.5-pro")).toBe("gemini");
    });

    test("checks the more specific category before the general one", () => {
        expect(resolveModel("gpt-5.4")).toBe("gpt-5.4");
        expect(resolveModel("claude-opus-4-7")).toBe("opus-4-7");
        expect(resolveModel("claude-fable-5")).toBe("fable-5");
        expect(resolveModel("claude-opus-4-8")).toBe("opus-4-8");
        expect(resolveModel("claude-sonnet-5")).toBe("sonnet-5");
    });

    test("selects GPT-6 Astra for point releases and snapshots before generic GPT", () => {
        expect(resolveModel("gpt-6-astra-preview")).toBe("gpt-6-astra");
        expect(resolveModel("gpt-6.3-astra")).toBe("gpt-6-astra");
        expect(resolveModel("gpt-6.3-astra-preview")).toBe("gpt-6-astra");
        expect(resolveModel("gpt-6.3-astral")).toBe("gpt");
    });

    test("selects gpt-5.6-sol only by its exact name", () => {
        expect(resolveModel("gpt-5.6-sol")).toBe("gpt-5.6-sol");
        expect(resolveModel("gpt-5.6-sol-2026-09-01")).toBe("gpt");
    });

    test("rejects empty and unknown names", () => {
        expect(resolveModel("")).toBeNull();
        expect(resolveModel("   ")).toBeNull();
        expect(resolveModel("llama-3")).toBeNull();
        expect(resolveModel("gpt5")).toBeNull();
    });
});
