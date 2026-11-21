/**
 * @fileoverview 验证缺少 Plan 时提议先跑 /plan 的各个分支
 */
import {describe, expect, test} from "bun:test";

import {genBenefitsFrom} from "../scripts/resolvers/gen-benefits-from.ts";

const OUTPUT = genBenefitsFrom().replace(/\s+/g, " ");

describe("genBenefitsFrom", () => {
    test("offers /plan when Plan selection returns NO_PLAN, including a goal mismatch", () => {
        expect(OUTPUT).toContain("When the Plan selection above returns `NO_PLAN` — no candidate, or the selected Plan does not match the current goal — offer the prerequisite skill");
    });

    test("offers two options and recommends running /plan", () => {
        expect(OUTPUT).toContain("- A) Run /parax-plan now (recommended — we'll pick up the work right after)");
        expect(OUTPUT).toContain("- B) Stop for now — I'll create the plan myself and re-run this skill");
    });

    test("uses the shared question fallback and follows the resolved option", () => {
        expect(OUTPUT).toContain("follow the fallback in the preamble's AskUserQuestion Format. Once the question is resolved, follow the selected option below.");
    });

    test("running /plan inline skips its preamble and handoff and reuses its Plan", () => {
        expect(OUTPUT).toContain("Read `${PARAX_ROOT}/skills/plan/SKILL.md` and follow it inline");
        expect(OUTPUT).toContain("skip plan's Preamble block (already in your context) and its Phase 6: Handoff section");
        expect(OUTPUT).toContain("keep its exact canonical `PLAN_FILE` and strict `PLAN_SNAPSHOT`");
        expect(OUTPUT).toContain("Do not re-run default selection or scan the Plan directory.");
        expect(OUTPUT).toContain("run `read-published` against that same `PLAN_FILE`. If the read succeeds, replace `PLAN_SNAPSHOT` with the complete returned object, and continue this skill from the step after the plan check above.");
    });

    test("stops Plan-dependent work before using a missing handoff", () => {
        expect(OUTPUT).toMatch(/fails to load or does not return both the published Plan's exact path and its complete snapshot, .*?stop the work that depends on that Plan\..*?`read-published`/);
    });

    test("stops at once after a decline and does not offer again", () => {
        expect(OUTPUT).toContain("If they choose B: stop cleanly.");
        expect(OUTPUT).toContain("Do not re-offer later in the session — if the plan check finds no plan again after a declined offer, stop with \"No matching plan — run /parax-plan first.\"");
    });
});
