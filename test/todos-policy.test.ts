/**
 * @fileoverview 验证共享待办规则的授权条件和各模式的写入范围
 */
import {describe, expect, test} from "bun:test";

import {genTodosFormat, genTodosPolicy} from "../scripts/resolvers/gen-todos-policy.ts";

describe("shared TODOS policy", () => {
    test("read mode leaves the formal file alone", () => {
        const text = genTodosPolicy("read");
        expect(text).toContain("Do not read the returned `target` or root `TODOS.md` directly");
        expect(text).not.toContain('parax-todos.ts" add');
    });

    test("add requires an explicit decision before writing the semantic input", () => {
        const text = genTodosPolicy("add");
        const command = 'bun "${PARAX_ROOT}/bin/parax-todos.ts" add "$TODO_INPUT"';
        expect(text).toContain(command);
        expect(text.slice(0, text.indexOf(command))).toContain("After an explicit Add decision");
        expect(text).toContain("stable `sourceKey`");
        expect(text).toContain("Changed content for a completed identity is rejected.");
        expect(text).not.toContain('parax-todos.ts" complete');
    });

    test("review permits a missing backlog but skips registration after read errors such as EACCES", () => {
        const text = genTodosPolicy("review");
        const disposition = text.split("\n\n").find((paragraph) => paragraph.includes("caller's TODO disposition step"));
        expect(disposition).toContain('use the one-item Add/Skip flow below only if the applicable `check` returned a canonical snapshot (exit `0`) or confirmed `status: "missing"` (exit `3`)');
        expect(disposition).toContain("For any other result, retain the diagnostic and existing decisions, report the deferred findings, and continue the review without asking Add/Skip or calling `add` for them.");
        expect(text).toContain("exact returned `id`");
        expect(text).not.toContain('parax-todos.ts" complete');
    });

    test("temporary JSON accepts fields in any order and requires non-empty text on one line", () => {
        const text = genTodosFormat();
        expect(text).toContain("Include every required field and no unknown fields.");
        expect(text).toContain("Field order, indentation and line endings do not matter.");
        expect(text).toContain("Each text value must fit on one non-empty line.");
    });

    test("the failure input includes the required fields after triage and approval", () => {
        const text = genTodosPolicy("failure");
        for (const field of ["component", "title", "what", "why", "context", "effort", "priority", "sourceKey"]) {
            expect(text).toContain(`"${field}"`);
        }
        expect(text).toContain("only after triage confirms that a pre-existing failure remains unresolved and the user explicitly chooses Add");
    });

    test("ship completes only items proven by the release diff and commits", () => {
        const text = genTodosPolicy("ship");
        expect(text).toContain('`status: "invalid"` and raw `content`');
        expect(text).toContain("the diff and commits clearly prove done; uncertain items stay open.");
        expect(text).toContain("the exact `X.Y.Z` release version, and UTC `YYYY-MM-DD` date");
        expect(text).toContain("An exact completed retry is a no-op.");
        expect(text).toContain("A different version or date for the same completed ID is a conflict");
        expect(text).toContain("Do not stage or write formal Markdown.");
    });
});
