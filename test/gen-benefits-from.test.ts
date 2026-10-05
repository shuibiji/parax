/**
 * @fileoverview 验证缺少 Plan 时提议先跑 /plan 的各个分支
 */
import {describe, expect, test} from "bun:test";

import {genBenefitsFrom} from "../scripts/resolvers/gen-benefits-from.ts";

const OUTPUT = genBenefitsFrom();

describe("genBenefitsFrom", () => {
    test("offers two options and recommends running /plan", () => {
        expect(OUTPUT).toContain("- A) Run /plan now (recommended — we'll pick up the work right after)");
        expect(OUTPUT).toContain("- B) Stop for now — I'll create the plan myself and re-run this skill");
    });

    test("an unattended child chooses to stop", () => {
        expect(OUTPUT).toContain("Choose B instead.");
    });

    test("a headless session ends with the fixed sentence", () => {
        expect(OUTPUT).toContain("\"No plan on branch\n<branch> — run /plan first, then re-run this skill.\"");
    });

    test("running /plan inline skips its preamble and handoff and reuses its Plan", () => {
        expect(OUTPUT).toContain("skip plan's Preamble block (already in your context) and\nits Phase 6: Handoff section");
        expect(OUTPUT).toContain("Do not re-run default selection or scan the Plan directory.");
    });

    test("stops when /plan returns no Plan", () => {
        expect(OUTPUT).toContain("If /plan returned no canonical `PLAN_FILE` and\n`PLAN_SNAPSHOT` (the user may have cancelled), stop");
    });

    test("does not offer again after a decline", () => {
        expect(OUTPUT).toContain("Do not re-offer later in the session");
    });
});
