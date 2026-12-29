/**
 * @fileoverview 验证三种禁止走捷径的写法按 Skill 区分
 */
import {describe, expect, test} from "bun:test";

import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {genAntiShortcut} from "../scripts/resolvers/gen-anti-shortcut.ts";

describe("genAntiShortcut", () => {
    test.each([["claude", "AskUserQuestion"], ["codex", "request_user_input"], ["agy", "ask_question"]] as const)("%s routes both review clauses to its question tool", (host, tool) => {
        for (const skill of ["review", "plan-review"]) {
            const output = renderTemplate("{{ANTI_SHORTCUT}}", skill, getHostConfig(host));
            expect(output).toContain(tool);
            expect(output.includes("AskUserQuestion")).toBe(host === "claude");
        }
    });

    test("all four plan reviews get the same review report clause", () => {
        const output = genAntiShortcut("plan-review");
        for (const skill of ["plan-design-review", "plan-eng-review", "plan-case-review"]) {
            expect(genAntiShortcut(skill)).toBe(output);
        }
        expect(renderTemplate("{{ANTI_SHORTCUT}}", "plan-review")).toBe(output);
        expect(output.startsWith("### Anti-shortcut clause\n\n")).toBe(true);
        const text = output.replace(/\s+/g, " ");
        expect(text).toContain("The `## PARAX REVIEW REPORT` is the OUTPUT of the interactive review, not a substitute for it.");
        expect(text).toContain("Do not dump findings into a plan write instead of handling them.");
        expect(text).toContain("If a non-trivial finding still needs a decision, follow the shared question flow before the verdict: use AskUserQuestion or its existing unavailable-tool and failure exits; a pending answer is not approval.");
        expect(text).toContain("Reuse an existing applicable decision instead of asking again.");
        expect(text).toContain("If there are no findings, skip finding-related questions.");
    });

    test("Implement forbids weakening tests and requires the applicable real verification", () => {
        const text = renderTemplate("{{ANTI_SHORTCUT}}", "implement").replace(/\s+/g, " ");
        expect(text.startsWith("**Anti-shortcut clause for implementation:**")).toBe(true);
        expect(text).toContain("Don't delete or weaken a test to make the suite green.");
        expect(text).toContain("Run the agreed checks before committing.");
        expect(text).toContain("Don't claim a scenario is covered without reading the test that proves it.");
        expect(text).toContain("Don't mark work as done until the applicable real verification is complete.");
        expect(text).toContain("report the actual command and whether the target and affected tests passed. Mark the work as verified only if all those tests passed.");
        expect(text).toContain("Report other failures and their actual disposition. A deferred failure still counts as a failed test.");
        expect(text).toContain("For approved non-TDD work, report how the agreed checks actually ran, without claiming a green test suite.");
    });

    test("Review asks before deciding, fixes mechanical findings directly, and forbids the other shortcuts", () => {
        const output = renderTemplate("{{ANTI_SHORTCUT}}", "review");
        expect(renderTemplate("{{ANTI_SHORTCUT}}", "other-skill")).toBe(output);
        const text = output.replace(/\s+/g, " ");
        expect(text.startsWith("**Anti-shortcut clause:**")).toBe(true);
        expect(text).toContain("For an ASK finding, use the shared question flow when Fix-First calls for a new decision in this review. Use AskUserQuestion or the shared flow's existing unavailable-tool and failure exits.");
        expect(text).toContain("Apply and verify a mechanical fix (AUTO-FIX) only within the scope authorized for this review.");
        expect(text).toContain("If the review is read-only or the file is outside that scope, leave it unchanged and report the finding as unfixed.");
        expect(text).toContain("Writing findings straight into the record instead of handling them");
        expect(text).toContain("deleting or weakening a test to make the suite green, narrowing a check so it can no longer fire, or marking a box ticked without doing the work behind it.");
    });
});
