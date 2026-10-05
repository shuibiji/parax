/**
 * @fileoverview 验证计划模式两节规则在两个前言等级下的内容
 */
import {describe, expect, test} from "bun:test";

import {genPlanMode} from "../scripts/resolvers/preamble/gen-plan-mode.ts";

describe("genPlanMode", () => {
    test("lists the operations allowed in plan mode", () => {
        expect(genPlanMode(2)).toContain(
            "allowed because they inform the plan: Bash, Read, `codex exec`/`codex review`, writes to the ParaX state root (`${PARAX_STATE_ROOT:-$HOME/.parax}/`), writes to the plan file, and `open` for generated artifacts.",
        );
    });

    test("tier one states the fallback for each session kind", () => {
        const output = genPlanMode(1);
        expect(output).toContain("`spawned` → choose the recommended reversible option and report irreversible choices to the parent");
        expect(output).toContain("`headless` → report `BLOCKED`");
        expect(output).toContain("`interactive` → present the same choices in prose and stop.");
    });

    test("tier two points to the question format fallback", () => {
        const output = genPlanMode(2);
        expect(output).toContain("follow the AskUserQuestion Format failure fallback");
        expect(output).not.toContain("For a tier-1 Skill");
    });

    test("the skill wins and plan mode ends only when the workflow finishes", () => {
        const output = genPlanMode(2);
        expect(output).toContain("the skill takes precedence over generic plan mode behavior");
        expect(output).toContain("At a STOP point, stop immediately.");
        expect(output).toContain("PLAN MODE EXCEPTION — ALWAYS RUN");
        expect(output).toContain("Call ExitPlanMode only after the skill workflow completes");
    });
});
