/**
 * @fileoverview 验证共享待办策略在各业务模式中的边界
 */
// Tier: gate · Cost: free · Method: static generated-prose guards.
import {describe, expect, test} from "bun:test";

import {genTodosPolicy, TODOS_POLICY_MODES} from "../scripts/resolvers/gen-todos-policy.ts";

const roleWords = /\b(expert|persona|reviewer|army|committee|panel)\b/i;

describe("shared TODOS policy", () => {
    test("defines the five business modes and rejects unknown modes", () => {
        expect(TODOS_POLICY_MODES).toEqual(["read", "add", "review", "failure", "ship"]);
        expect(() => genTodosPolicy("unknown")).toThrow("TODOS_POLICY requires");
    });

    test("read mode separates open work from Completed without writing", () => {
        const text = genTodosPolicy("read");
        expect(text).toContain("bun ${PARAX_ROOT}/bin/parax-todos.ts check");
        expect(text).toContain("Read that exact target only when the status is `canonical`");
        expect(text).toContain("before `## Completed`");
        expect(text).toContain("Do not write");
        expect(text).not.toContain("parax-todos.ts add");
        expect(text).not.toMatch(roleWords);
    });

    test("add mode writes only after one explicit Add decision and makes Skip a no-op", () => {
        const text = genTodosPolicy("add");
        expect(text).toContain("one item at a time");
        expect(text).toContain("Add");
        expect(text).toContain("Skip");
        expect(text).toContain("Skip writes nothing");
        expect(text).toContain("stable `sourceKey`");
        expect(text).toContain("parax-todos.ts add < \"$TODO_INPUT\"");
        expect(text.indexOf("explicit Add decision")).toBeLessThan(text.indexOf("parax-todos.ts add"));
        expect(text).not.toContain("parax-todos.ts complete");
        expect(text).not.toMatch(roleWords);
    });

    test("review mode annotates proven fixes but leaves completion to Ship", () => {
        const text = genTodosPolicy("review");
        expect(text).toContain("exact `parax-todo-id`");
        expect(text).toContain("parax-todos.ts annotate-fixed");
        expect(text).toContain("pending ship");
        expect(text).toContain("Only Ship moves an item to `## Completed`");
        expect(text).toContain("each deferred finding");
        expect(text).not.toContain("parax-todos.ts complete");
        expect(text).not.toMatch(roleWords);
    });

    test("failure mode records a confirmed unresolved failure as P0 with full fields", () => {
        const text = genTodosPolicy("failure");
        expect(text).toContain('"priority": "P0"');
        for (const field of ["component", "title", "what", "why", "context", "effort", "sourceKey"]) {
            expect(text).toContain(`"${field}"`);
        }
        expect(text).toContain("only after triage confirms");
        expect(text).not.toContain("standard header");
        expect(text).not.toMatch(roleWords);
    });

    test("ship mode uses a two-confirmation replacement and conservative X.Y.Z completion", () => {
        const text = genTodosPolicy("ship");
        const prepare = text.indexOf("first confirmation");
        const diff = text.indexOf("exact old-to-staged diff");
        const replaceApproval = text.indexOf("second confirmation");
        const replace = text.indexOf("parax-todos.ts replace", replaceApproval);
        expect(prepare).toBeGreaterThan(-1);
        expect(prepare).toBeLessThan(diff);
        expect(diff).toBeLessThan(replaceApproval);
        expect(replaceApproval).toBeLessThan(replace);
        expect(text).toContain("byte-for-byte unchanged");
        expect(text).toContain("npm-compatible `X.Y.Z`");
        expect(text).toContain("UTC `YYYY-MM-DD`");
        expect(text).toContain("parax-todos.ts complete");
        expect(text).toContain("Uncertain items stay open");
        expect(text).toContain("rerun is a no-op");
        expect(text).not.toMatch(roleWords);
    });
});
