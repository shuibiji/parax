/**
 * @fileoverview 验证计划模式两节规则在两个前言等级下的内容
 */
import {describe, expect, test} from "bun:test";

import {genPlanMode} from "../scripts/resolvers/preamble/gen-plan-mode.ts";

describe("genPlanMode", () => {
    test("lists the six kinds of operation allowed in plan mode", () => {
        expect(genPlanMode(2)).toContain(
            "allowed because they inform the plan: the ParaX browser command (`parax-browser.ts`), the ParaX design command (`parax-design.ts`), `codex exec`/`codex review`, writes to the ParaX state directory (`${PARAX_STATE_ROOT:-$HOME/.parax}/`), writes to the plan file, and `open` for generated artifacts.",
        );
    });

    test("both tiers list safe operations before skill invocation and allow skill questions to end the turn", () => {
        for (const tier of [1, 2]) {
            const output = genPlanMode(tier);
            const lines = output.split("\n");
            const safeOperations = lines.indexOf("## Plan Mode Safe Operations");
            const skillInvocation = lines.indexOf("## Skill Invocation During Plan Mode");
            expect(safeOperations).toBeGreaterThan(-1);
            expect(skillInvocation).toBeGreaterThan(safeOperations);
            expect(output).toContain("A question from the skill ends the turn.");
            expect(output).toContain("may go unasked when the skill's conditions hold");
        }
    });

    test("the skill wins, STOP halts and exception commands still run", () => {
        const output = genPlanMode(2);
        expect(output).toContain("the skill takes precedence over generic plan mode behavior");
        expect(output).toContain("Follow it in its documented order.");
        expect(output).toContain("At a STOP point, stop immediately. Do not continue the workflow or call ExitPlanMode there.");
        expect(output).toContain("Commands marked \"PLAN MODE EXCEPTION — ALWAYS RUN\" execute.");
    });

    test("ExitPlanMode is called only on completion, cancel or leaving plan mode", () => {
        expect(genPlanMode(1)).toContain("Call ExitPlanMode only after the skill workflow completes, or if the user tells you to cancel the skill or leave plan mode.");
    });

    test("tier two follows the shared question format and tier one asks in chat", () => {
        expect(genPlanMode(2)).toContain("For questions, follow AskUserQuestion Format.");
        expect(genPlanMode(1)).toContain("Without a shared question format, ask in chat and wait for the user's reply.");
        expect(genPlanMode(1)).not.toContain("AskUserQuestion Format");
    });
});
