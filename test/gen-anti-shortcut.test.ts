/**
 * @fileoverview 验证三种禁止走捷径的写法按 Skill 区分
 */
import {describe, expect, test} from "bun:test";

import {genAntiShortcut} from "../scripts/resolvers/gen-anti-shortcut.ts";

describe("genAntiShortcut", () => {
    test("all four plan reviews get the same review report clause", () => {
        const output = genAntiShortcut("plan-review");
        for (const skill of ["plan-design-review", "plan-eng-review", "plan-case-review"]) {
            expect(genAntiShortcut(skill)).toBe(output);
        }
        const text = output.replace(/\s+/g, " ");
        expect(text).toContain("**The `## PARAX REVIEW REPORT` is the OUTPUT of the interactive review, not a substitute for it.**");
        expect(text).toContain("If a non-trivial finding still needs a decision, follow the shared question flow before the verdict: use AskUserQuestion or its existing unavailable-tool and failure exits.");
        expect(text).toContain("Reuse an existing applicable decision instead of asking again.");
        expect(text).toContain("Zero findings require no question.");
        expect(text).toContain("while a finding still needs a decision, stop and follow that flow; a pending answer is not approval.");
    });

    test("Implement forbids weakening tests and requires the applicable real verification", () => {
        const text = genAntiShortcut("implement").replace(/\s+/g, " ");
        expect(text.startsWith("**Anti-shortcut clause for implementation:**")).toBe(true);
        expect(text).toContain("Don't delete or weaken a test to make the suite green.");
        expect(text).toContain("Don't skip verify before committing.");
        expect(text).toContain("Don't claim a scenario is covered without reading the test that proves it.");
        expect(text).toContain("normal TDD work needs the real test command and its passing output; approved non-TDD work reports the agreed checks as they actually ran, never as a green test suite.");
    });

    test("Review asks before deciding, fixes mechanical findings directly, and forbids the other shortcuts", () => {
        const output = genAntiShortcut("review");
        const text = output.replace(/\s+/g, " ");
        expect(text.startsWith("**Anti-shortcut clause:**")).toBe(true);
        expect(text).toContain("A finding that needs a decision (ASK) follows the shared question flow, using AskUserQuestion or its existing unavailable-tool and failure exits, before any conclusion.");
        expect(text).toContain("A mechanical fix (AUTO-FIX) is applied directly and then verified.");
        expect(text).toContain("Writing findings straight into the record instead of handling them");
        expect(text).toContain("deleting or weakening a test to make the suite green, narrowing a check so it can no longer fire, or marking a box ticked without doing the work behind it.");
        expect(output).not.toBe(genAntiShortcut("plan-review"));
        expect(output).not.toBe(genAntiShortcut("implement"));
    });
});
