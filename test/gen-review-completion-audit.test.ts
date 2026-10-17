/**
 * @fileoverview 验证评审和发布两种计划完成度审计及计划验证执行
 */
import {describe, expect, test} from "bun:test";

import {genCompletionAudit, genShipPlanVerification} from "../scripts/resolvers/gen-review-completion-audit.ts";
import {genTodosPolicy} from "../scripts/resolvers/gen-todos-policy.ts";

const REVIEW = genCompletionAudit("review");
const SHIP = genCompletionAudit("ship");

describe("shared audit rules", () => {
    test.each(["review", "ship"] as const)("%s summary matches every example item", (mode) => {
        const output = genCompletionAudit(mode);
        const statuses = ["DONE", "PARTIAL", "NOT DONE", "CHANGED", "UNVERIFIABLE"];
        const rows = [...output.matchAll(/^\s*\[(DONE|PARTIAL|NOT DONE|CHANGED|UNVERIFIABLE)\]/gm)]
            .map((match) => match[1]);
        expect(rows.length).toBeGreaterThan(0);
        const counts = statuses.map((status) => rows.filter((row) => row === status).length);
        expect(output).toContain(
            `COMPLETION: ${counts[0]}/${rows.length} DONE · ${counts[1]} PARTIAL · ${counts[2]} NOT DONE · ${counts[3]} CHANGED · ${counts[4]} UNVERIFIABLE`,
        );
    });
    test("extracts at most fifty items in plan order", () => {
        for (const output of [REVIEW, SHIP]) {
            expect(output).toContain("**Cap:** Extract at most 50 items, **in the order they appear in the plan file** — first 50,");
        }
    });

    test.each(["review", "ship"] as const)("%s checks file existence without treating it as content proof", (mode) => {
        const output = genCompletionAudit(mode);
        expect(output).toContain("File exists → DONE only when file existence is the entire requirement.");
        expect(output).toContain("File missing → NOT DONE");
        expect(output).toContain("check it with `[ -f <path> ]` when its repository is reachable");
        expect(output).toContain("An existing file completes only an existence-only requirement.");
    });

    test.each(["review", "ship"] as const)("%s preserves content checks for concrete paths", (mode) => {
        const output = genCompletionAudit(mode);
        const pathRule = output.split("**Path concreteness rule.**")[1]!.split("**Honesty rule.**")[0]!;
        expect(pathRule).toContain("Content and functionality requirements keep their own verification rules");
        expect(pathRule).toContain("file existence cannot override a failed check or turn UNVERIFIABLE into DONE");
        expect(output).toContain("a failing one demotes to NOT DONE");
        expect(output).toContain("No validator available: classify UNVERIFIABLE");
        expect(output).toContain("that existence check does not replace content or functionality verification");
    });

    test("treats an unresolved base as an unknown diff", () => {
        expect(REVIEW).toContain("- `DIFF_BASE` EMPTY (base unresolvable) → the branch diff is UNKNOWN, not empty.");
    });
});

describe("review audit", () => {
    test("falls back to three intent sources without a Plan", () => {
        expect(REVIEW).toContain("1. **Commit messages:**");
        expect(REVIEW).toContain("2. **Configured TODO artifact:**");
        expect(REVIEW).toContain("3. **PR description:**");
    });

    test("uses only parsed open TODO records", () => {
        expect(REVIEW).toContain("Only exit `0` is usable: extract the returned `open` records related to this branch, never the returned `target` or root `TODOS.md`.");
        expect(REVIEW).toContain('Exit `3` with `status: "missing"` means there is no TODO file; any other exit or malformed JSON stops this completion audit');
    });

    test("skips the audit when no source has intent", () => {
        expect(REVIEW).toContain("Print \"No intent sources — skipping completion\naudit.\"");
    });

    test("logs learnings only for plan-sourced gaps", () => {
        expect(REVIEW).toContain("- Item source is `plan` → log a learning");
        expect(REVIEW).toContain("- Item source is `fallback` → do NOT log.");
        expect(REVIEW).toContain("original diagnostic and STOP dependent steps");
        expect(REVIEW).toContain("type, key, and complete content");
        expect(REVIEW).toContain("A limited search with no match does not prove absence");
        expect(REVIEW).toContain("report saving as unconfirmed");
    });

    test("defers through the shared add policy", () => {
        expect(REVIEW).toContain(genTodosPolicy("add"));
    });

    test("confirms unverifiable items one at a time", () => {
        expect(REVIEW).toContain("confirm each ONE AT A TIME via AskUserQuestion");
    });
});

describe("ship audit", () => {
    test("reads only the frozen Plan", () => {
        expect(SHIP).toContain("**Use the frozen plan from the parent workflow.**");
        expect(SHIP).toContain("**Plan UNREADABLE** (permissions, encoding, parse failure) → do NOT emit a count object.");
        expect(SHIP).not.toContain("Extract from fallback sources");
    });

    test("leaves independent CASE verification to Step 9 without counting it twice", () => {
        expect(SHIP).toContain("independent CASE artifact belonging to this exact Plan");
        expect(SHIP).toContain("Do not read an embedded CASE report");
        expect(SHIP).toContain("the same scenarios again in this completion audit");
    });

    test("orders the four gates", () => {
        const positions = [
            "1. **Any NOT DONE items**",
            "2. **Any UNVERIFIABLE items**",
            "3. **Only PARTIAL items:**",
            "4. **All DONE or CHANGED:**",
        ].map((label) => SHIP.indexOf(label));
        expect(positions.every((position) => position > -1)).toBe(true);
        expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    });

    test("records the verification result in a fixed order", () => {
        const output = genShipPlanVerification();
        expect(output).toContain("→ `\"skipped\"`.");
        expect(output).toContain("2. Something ran and any of it FAILED → `\"fail\"`.");
        expect(output).toContain("3. Something ran and all of it passed → `\"pass\"`.");
    });
});
