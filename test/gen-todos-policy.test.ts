/**
 * @fileoverview 验证项目待办规则的读取、五种模式和访问分类
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readdirSync} from "node:fs";
import {join} from "node:path";

import {genTodosPolicy, validateTodosSkillAccess} from "../scripts/resolvers/gen-todos-policy.ts";

const ROOT = join(import.meta.dir, "..");

describe("genTodosPolicy", () => {
    test("reads only through the parsed check result", () => {
        const output = genTodosPolicy("read");
        expect(output).toContain("bun ${PARAX_ROOT}/bin/parax-todos.ts check");
        expect(output).toContain("Treat exit `0` as the only canonical state and consume the returned `content`, `open`, and `completed` fields. Do not read the returned `target` or root `TODOS.md` directly.");
        expect(output).toContain("Exit `3` with `status: \"missing\"` is the fixed optional no-data state.");
        expect(output).toContain("Any other exit, malformed JSON, or existing malformed file stops this TODO flow");
        expect(output).toContain("Do not write, annotate, or complete any item in this mode.");
    });

    test("adds approved items one at a time", () => {
        const output = genTodosPolicy("add");
        expect(output).toContain("Handle proposed backlog work one item at a time.");
        expect(output).toContain("Skip writes nothing. Never batch several independent items behind one approval.");
        expect(output).toContain("bun ${PARAX_ROOT}/bin/parax-todos.ts add \"$TODO_INPUT\"");
        expect(output).toContain("This path never completes an item.");
    });

    test("review annotates a proven fix without moving the item", () => {
        const output = genTodosPolicy("review");
        expect(output).toContain(genTodosPolicy("add"));
        expect(output).toContain("bun ${PARAX_ROOT}/bin/parax-todos.ts annotate-fixed \"$TODO_INPUT\"");
        expect(output).toContain("This upserts the pending-ship annotation without moving the item. Only Ship moves an item to `## Completed`.");
    });

    test("failure mode records a P0 test item after an explicit Add", () => {
        const output = genTodosPolicy("failure");
        expect(output).toContain("\"component\": \"Tests\"");
        expect(output).toContain("\"priority\": \"P0\"");
        expect(output).toContain("After a successful add, treat the pre-existing failure as non-blocking and continue.");
    });

    test("ship creates on request, completes proven items and reports stats", () => {
        const output = genTodosPolicy("ship");
        expect(output).toContain("If `check` returns the fixed missing state, ask Create or Skip.");
        expect(output).toContain("run `bun ${PARAX_ROOT}/bin/parax-todos.ts init`");
        expect(output).toContain("Complete only an exact item whose whole `what` is satisfied and whose `fixed` field is present.");
        expect(output).toContain("bun ${PARAX_ROOT}/bin/parax-todos.ts complete \"$TODO_INPUT\"");
        expect(output).toContain("Finish with `bun ${PARAX_ROOT}/bin/parax-todos.ts stats`");
    });

    test.each(["add", "review", "failure", "ship"])("%s checks actual saved content after a failed mutation", (mode) => {
        const output = genTodosPolicy(mode);
        expect(output).toContain("If any TODO mutation exits nonzero");
        expect(output).toContain("bun ${PARAX_ROOT}/bin/parax-todos.ts check");
        expect(output).toContain("original `sourceKey` or exact returned `id`");
        expect(output).toContain("If saving is confirmed,\ndo not repeat the operation");
        expect(output).toContain("unconfirmed and stops this TODO flow");
        expect(output).toContain("Do not infer zero writes from an error, add an automatic retry");
    });

    test("rejects an unknown or missing mode", () => {
        expect(() => genTodosPolicy("bogus")).toThrow("TODOS_POLICY requires read | add | review | failure | ship (got bogus)");
        expect(() => genTodosPolicy(undefined)).toThrow("(got missing)");
    });
});

describe("validateTodosSkillAccess", () => {
    test("reports missing and stale classifications", () => {
        expect(validateTodosSkillAccess(["plan", "new-skill"], {plan: "read", old: "ignore"})).toEqual([
            "missing TODO access classification for new-skill",
            "stale TODO access classification for old",
        ]);
    });

    test("classifies every production Skill exactly once", () => {
        const skills = readdirSync(join(ROOT, "skills")).filter((name) => existsSync(join(ROOT, "skills", name, "SKILL.md.tmpl")));
        expect(validateTodosSkillAccess(skills)).toEqual([]);
    });
});
