/**
 * @fileoverview 验证缺少 Plan 时提议先跑 /plan 的各个分支
 */
import {describe, expect, test} from "bun:test";

import {genBenefitsFrom} from "../scripts/resolvers/gen-benefits-from.ts";

const OUTPUT = genBenefitsFrom();

describe("genBenefitsFrom", () => {
    test("offers /plan when Plan selection returns NO_PLAN, including a goal mismatch", () => {
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("When the Plan selection above returns `NO_PLAN` — no candidate, or the selected Plan does not match the current goal — offer the prerequisite skill");
    });

    test("offers two options and recommends running /plan", () => {
        expect(OUTPUT).toContain("- A) Run /parax-plan now (recommended — we'll pick up the work right after)");
        expect(OUTPUT).toContain("- B) Stop for now — I'll create the plan myself and re-run this skill");
    });

    test("a failed question follows the shared fallback, so a spawned session takes A", () => {
        const text = OUTPUT.replace(/\s+/g, " ");
        expect(text).toContain("If AskUserQuestion is unavailable or fails, follow the preamble's AskUserQuestion failure fallback; a `spawned` session takes the recommended A and continues on the A path.");
        expect(text).not.toContain("overrides the preamble's AskUserQuestion failure fallback");
    });

    test("running /plan inline skips its preamble and handoff and reuses its Plan", () => {
        const text = OUTPUT.replace(/\s+/g, " ");
        expect(text).toContain("Read `${PARAX_ROOT}/skills/plan/SKILL.md` and follow it inline");
        expect(OUTPUT).toContain("skip plan's Preamble block (already in your context) and\nits Phase 6: Handoff section");
        expect(text).toContain("When /parax-plan completes, keep its exact canonical `PLAN_FILE` and strict `PLAN_SNAPSHOT`.");
        expect(OUTPUT).toContain("Do not re-run default selection or scan the Plan directory.");
        expect(text).toContain("run `read-published` against that same `PLAN_FILE`, replace `PLAN_SNAPSHOT` with the complete returned object, and continue this skill from the step after the plan check above.");
    });

    test("stops when /plan returns no Plan", () => {
        expect(OUTPUT).toContain("If /parax-plan returned no canonical `PLAN_FILE` and\n`PLAN_SNAPSHOT` (the user may have cancelled), stop");
    });

    test("stops at once after a decline and does not offer again", () => {
        const text = OUTPUT.replace(/\s+/g, " ");
        expect(text).toContain("If they choose B: stop cleanly.");
        expect(text).toContain("Do not re-offer later in the session — if the plan check finds no plan again after a declined offer, stop with \"No matching plan — run /parax-plan first.\"");
    });
});
