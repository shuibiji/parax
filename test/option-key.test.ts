/**
 * @fileoverview 验证界面选项文字稳定映射到登记键
 */
import {describe, expect, test} from "bun:test";
import {resolveOptionKey} from "../lib/option-key.ts";

// 生产选项登记键
const KEYS = ["accept", "revise", "reject"] as const;

describe("label-based option keys", () => {
    test("matches plain labels to keys without case sensitivity", () => {
        expect(resolveOptionKey(KEYS, "Accept", ["Accept", "Revise", "Reject"])).toBe("accept");
        expect(resolveOptionKey(KEYS, "REJECT", ["Accept", "Revise", "Reject"])).toBe("reject");
    });

    test("removes the recommended suffix before matching", () => {
        expect(resolveOptionKey(KEYS, "Accept (recommended)", ["Accept (recommended)", "Revise", "Reject"]))
            .toBe("accept");
    });

    test("removes letter prefixes with every supported separator", () => {
        const shown = ["A) Accept", "B) Revise", "C) Reject"];
        expect(resolveOptionKey(KEYS, "A) Accept", shown)).toBe("accept");
        expect(resolveOptionKey(KEYS, "B. Revise", shown)).toBe("revise");
        expect(resolveOptionKey(KEYS, "C: Reject", shown)).toBe("reject");
        expect(resolveOptionKey(KEYS, "A、Accept", shown)).toBe("accept");
    });

    test("treats spaces and hyphens as equivalent", () => {
        const keys = ["switch", "continue-here"];
        expect(resolveOptionKey(keys, "Continue here", ["Switch", "Continue here"]))
            .toBe("continue-here");
    });

    test("matches text when display order differs from key order", () => {
        // 推荐项可以移动到首位，因此不能按位置取键
        const shown = ["Reject (recommended)", "Revise", "Accept"];
        expect(resolveOptionKey(KEYS, "Reject (recommended)", shown)).toBe("reject");
        expect(resolveOptionKey(KEYS, "Accept", shown)).toBe("accept");
    });
});

describe("single-letter answers", () => {
    test("resolves a letter through the current display order", () => {
        const shown = ["Reject (recommended)", "Revise", "Accept"];
        expect(resolveOptionKey(KEYS, "A", shown)).toBe("reject");
        expect(resolveOptionKey(KEYS, "B", shown)).toBe("revise");
        expect(resolveOptionKey(KEYS, "C", shown)).toBe("accept");
    });

    test("uses the displayed row when only some original letters remain", () => {
        expect(resolveOptionKey(KEYS, "B", ["B) Revise", "C) Reject"])).toBe("revise");
        expect(resolveOptionKey(KEYS, "C", ["B) Revise", "C) Reject"])).toBe("reject");
    });

    test("accepts lowercase letters", () => {
        expect(resolveOptionKey(KEYS, "b", ["Accept", "Revise", "Reject"])).toBe("revise");
    });

    test("does not guess when a letter exceeds the displayed option count", () => {
        expect(resolveOptionKey(KEYS, "D", ["Accept", "Revise"])).toBeUndefined();
    });

    test("matches a single-letter label before interpreting its position", () => {
        expect(resolveOptionKey(["a", "b"], "A", ["B", "A"])).toBe("a");
        expect(resolveOptionKey(["a", "b"], "B", ["B", "A"])).toBe("b");
    });
});

describe("unresolved option keys", () => {
    test("returns undefined without registered keys", () => {
        expect(resolveOptionKey(undefined, "Accept", ["Accept"])).toBeUndefined();
        expect(resolveOptionKey([], "Accept", ["Accept"])).toBeUndefined();
    });

    test("returns undefined when the label matches no key", () => {
        expect(resolveOptionKey(KEYS, "Something else", ["Something else"])).toBeUndefined();
    });

    test("returns undefined for an empty label", () => {
        expect(resolveOptionKey(KEYS, "", ["Accept"])).toBeUndefined();
        expect(resolveOptionKey(KEYS, "   ", ["Accept"])).toBeUndefined();
    });

    test("returns undefined for a prefix without label text", () => {
        expect(resolveOptionKey(KEYS, "A)", ["A)", "B)"])).toBeUndefined();
    });

    test("returns undefined for duplicate normalized labels", () => {
        // 两行文字相同无法确定用户选择的是哪一项
        const shown = ["Accept", "Accept"];
        expect(resolveOptionKey(KEYS, "Accept", shown)).toBeUndefined();
    });
});
