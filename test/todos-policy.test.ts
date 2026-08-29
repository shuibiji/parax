/**
 * @fileoverview 验证共享待办策略在各业务模式中的边界
 */
import {describe, expect, test} from "bun:test";

import {genTodosPolicy, TODOS_POLICY_MODES} from "../scripts/resolvers/gen-todos-policy.ts";

const roleWords = /\b(expert|persona|reviewer|army|committee|panel)\b/i;

describe("shared TODOS policy", () => {
    test("defines the five business modes and rejects unknown modes", () => {
        expect(TODOS_POLICY_MODES).toEqual(["read", "add", "review", "failure", "ship"]);
        expect(() => genTodosPolicy("unknown")).toThrow("TODOS_POLICY requires");
    });

    test("read mode consumes strict parser output without reading the formal file", () => {
        const text = genTodosPolicy("read");
        expect(text).toContain("bun ${PARAX_ROOT}/bin/parax-todos.ts check");
        expect(text).toContain("returned `content`, `open`, and `completed` fields");
        expect(text).toContain("Do not read the returned `target` or root `TODOS.md` directly");
        expect(text).toContain("Exit `3`");
        expect(text).toContain("fixed optional no-data state");
        expect(text).toContain("Any other exit");
        expect(text).toContain("Do not write");
        expect(text).not.toContain("parax-todos.ts add");
        expect(text).not.toMatch(roleWords);
    });

    test("add mode writes one semantic JSON path only after an explicit decision", () => {
        const text = genTodosPolicy("add");
        expect(text).toContain("one item at a time");
        expect(text).toContain("Add");
        expect(text).toContain("Skip writes nothing");
        expect(text).toContain("stable `sourceKey`");
        expect(text).toContain("Write tool");
        expect(text).toContain('parax-todos.ts add "$TODO_INPUT"');
        expect(text.indexOf("explicit Add decision")).toBeLessThan(text.indexOf("parax-todos.ts add"));
        expect(text).toContain("completed identity");
        expect(text).not.toContain("parax-todos.ts complete");
        expect(text).not.toContain("< \"$TODO_INPUT\"");
        expect(text).not.toMatch(roleWords);
    });

    test("review mode uses parsed IDs and leaves completion to Ship", () => {
        const text = genTodosPolicy("review");
        expect(text).toContain("returned `open` records");
        expect(text).toContain("exact returned `id`");
        expect(text).toContain('parax-todos.ts annotate-fixed "$TODO_INPUT"');
        expect(text).toContain("pending-ship annotation");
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
        expect(text).toContain('parax-todos.ts add "$TODO_INPUT"');
        expect(text).not.toContain("standard header");
        expect(text).not.toMatch(roleWords);
    });

    test("ship mode initializes missing state and completes only proven fixed IDs", () => {
        const text = genTodosPolicy("ship");
        expect(text).toContain("fixed missing state");
        expect(text).toContain("ask Create or Skip");
        expect(text).toContain("parax-todos.ts init");
        expect(text).toContain("do not stage or write formal Markdown");
        expect(text).toContain("malformed existing candidate");
        expect(text).toContain("no reorganization or whole-file replacement path");
        expect(text).toContain("whose `fixed` field is present");
        expect(text).toContain("exact `X.Y.Z` release version");
        expect(text).toContain("UTC `YYYY-MM-DD`");
        expect(text).toContain('parax-todos.ts complete "$TODO_INPUT"');
        expect(text).toContain("Uncertain items stay open");
        expect(text).toContain("exact completed retry is a no-op");
        expect(text).toContain("different version or date");
        expect(text).not.toContain("parax-todos.ts replace");
        expect(text).not.toContain("disorganized");
        expect(text).not.toMatch(roleWords);
    });
});
