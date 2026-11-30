/**
 * @fileoverview 验证计划模式两节规则在两个前言等级下的内容
 */
import {describe, expect, test} from "bun:test";

import {genPlanMode} from "../scripts/resolvers/preamble/gen-plan-mode.ts";

describe("genPlanMode", () => {
    test("lists the six kinds of operation allowed in plan mode", () => {
        expect(genPlanMode(2)).toContain(
            "use the following operations when the current skill calls for them and the user has authorized the work: the ParaX browser command (`parax-browser.ts`), the ParaX design command (`parax-design.ts`), `codex exec` or `codex review`, writes to the ParaX state directory (`${PARAX_STATE_ROOT:-$HOME/.parax}/`), writes to the plan file, and `open` for generated artifacts.",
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
            expect(output).toContain("If the skill explicitly allows you to settle a question yourself, do so only when its stated conditions hold");
        }
    });

    test("the skill wins, STOP halts and exception commands still run", () => {
        const output = genPlanMode(2);
        expect(output).toContain("When the user invokes a skill in plan mode");
        expect(output).toContain("follow the skill's instructions in their documented order.");
        expect(output).toContain("At a STOP point, stop immediately and leave plan mode active.");
        expect(output).toContain("Run commands marked \"PLAN MODE EXCEPTION — ALWAYS RUN\" as directed.");
    });

    test("ExitPlanMode is called only on completion, cancel or leaving plan mode", () => {
        expect(genPlanMode(1)).toContain("Call ExitPlanMode only after the skill workflow is complete, including its required checks and approvals, or when the user asks to cancel the skill or leave plan mode.");
    });

    test("tier two follows the shared question format and tier one asks in chat", () => {
        expect(genPlanMode(2)).toContain("For questions, follow AskUserQuestion Format.");
        expect(genPlanMode(1)).toContain("In an interactive session, ask in chat and wait for the user's reply.");
        expect(genPlanMode(1)).toContain("In a spawned session, do not send a chat question.");
        expect(genPlanMode(2, "codex")).toContain("follow this host's rules for ending plan mode");
        expect(genPlanMode(2, "codex")).not.toContain("ExitPlanMode");
        expect(genPlanMode(1)).not.toContain("AskUserQuestion Format");
    });
});
