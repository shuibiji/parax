/**
 * @fileoverview 验证三种禁止走捷径的写法按 Skill 区分
 */
import {describe, expect, test} from "bun:test";

import {genAntiShortcut} from "../scripts/resolvers/gen-anti-shortcut.ts";

describe("genAntiShortcut", () => {
    test("Plan Review guards its review report", () => {
        expect(genAntiShortcut("plan-review")).toContain("**The `## PARAX REVIEW REPORT` is the OUTPUT of the interactive review, not a substitute\nfor it.**");
    });

    test("Implement forbids weakening tests and unverified completion", () => {
        const output = genAntiShortcut("implement");
        expect(output.startsWith("**Anti-shortcut clause for implementation:**")).toBe(true);
        expect(output).toContain("Don't delete or weaken a test");
    });

    test("other Skills route findings through questions", () => {
        const output = genAntiShortcut("review");
        expect(output.startsWith("**Anti-shortcut clause:**")).toBe(true);
        expect(output).toContain("the path from finding to verdict\ngoes THROUGH AskUserQuestion");
        expect(output).toContain("deleting or weakening a test");
    });
});
