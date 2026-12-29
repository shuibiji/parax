/**
 * @fileoverview 验证缺少 Plan 时提议先跑 /plan 的各个分支
 */
import {describe, expect, test} from "bun:test";

import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {genBenefitsFrom} from "../scripts/resolvers/gen-benefits-from.ts";

const OUTPUT = genBenefitsFrom().replace(/\s+/g, " ");

describe("genBenefitsFrom", () => {
    test.each([["claude", "AskUserQuestion"], ["codex", "request_user_input"], ["agy", "ask_question"]] as const)("%s offers the prerequisite through the host question tool", (host, tool) => {
        const text = renderTemplate("{{BENEFITS_FROM}}", "autoplan", getHostConfig(host));
        expect(text).toContain(`Say to the user via ${tool}:`);
        expect(text).toContain(`If ${tool} is unavailable`);
        expect(text).toContain("carried exact reference branch");
    });

    test("offers /plan when Plan selection returns NO_PLAN, including a goal mismatch", () => {
        expect(OUTPUT).toContain("When the Plan selection above returns `NO_PLAN` — no candidate, or the default candidate does not match the current goal — offer the prerequisite skill");
    });

    test("preserves explicit read errors and lists candidates on a rejected selection", () => {
        expect(OUTPUT).toContain("If the user says the selection is wrong, list the candidates instead.");
        expect(OUTPUT).toContain("Preserve any error reading an explicit or carried reference");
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
        expect(OUTPUT).toContain("Use the returned `PLAN_FILE` even if the accompanying snapshot is missing or incomplete.");
        expect(OUTPUT).toContain("Do not re-run default selection or list other Plans.");
        expect(OUTPUT).toContain("run `read-published` against that same `PLAN_FILE`. If the read succeeds, set `PLAN_SNAPSHOT` to the complete returned object and continue this skill from the step after the plan check above.");
    });

    test("stops Plan-dependent work when the skill fails to load or returns no exact reference", () => {
        expect(OUTPUT).toMatch(/fails to load or does not return the exact reference to the Plan it published for this request, .*?stop the work that depends on that Plan\..*?`read-published`/);
    });

    test("stops at once after a decline and does not offer again", () => {
        expect(OUTPUT).toContain("If they choose B: stop cleanly. \"Once your plan is ready, re-run this skill.\"");
        expect(OUTPUT).toContain("Do not re-offer later in the session. If the plan check returns `NO_PLAN` again, stop with \"No matching plan found. Re-run this skill when the plan is ready.\"");
    });
});
