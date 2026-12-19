/**
 * @fileoverview 验证计划模式两节规则在两个前言等级下的内容
 */
import {describe, expect, test} from "bun:test";

import {genPlanMode} from "../scripts/resolvers/preamble/gen-plan-mode.ts";

describe("genPlanMode", () => {
    test("lists the authorized operations and distinguishes the formal Plan from the host plan file", () => {
        const output = genPlanMode(2);
        expect(output).toContain("In plan mode, use the following operations only when the current skill calls for them and the user has authorized the work. You may run `parax-browser.ts`, `parax-design.ts`, `parax-agent.ts`, `parax-codex.ts` or `codex review`, and view or open generated artifacts as the skill directs.");
        expect(output).toContain("You may write to the ParaX state directory (`${PARAX_STATE_ROOT:-$HOME/.parax}/`), the host's own plan file, or temporary files the skill specifies outside the project repository. Only Routing Setup may update the host's global routing instructions file, and only with the user's explicit consent. Do not write anywhere else. Store the formal ParaX Plan in `parax.db` and refer to it as `parax-plan://<slug>/<plan_key>`. Keep working drafts and attachments separate. Do not modify files in the project repository.");
    });

    test("Codex lists browser and design commands without offering a Codex review", () => {
        const output = genPlanMode(2, "codex");
        expect(output).toContain("You may run `parax-browser.ts`, `parax-design.ts` or `parax-agent.ts`, and view or open generated artifacts as the skill directs.");
        expect(output).not.toContain("parax-codex.ts");
        expect(output).not.toContain("codex review");
    });

    test.each([1, 2])("AGY tier %i uses the host exit and keeps plugin rules outside plan writes", (tier) => {
        const output = genPlanMode(tier, "agy");
        expect(output).toContain("`parax-browser.ts`, `parax-design.ts`, `parax-agent.ts`, `parax-codex.ts` or `codex review`");
        expect(output).not.toContain("may update the host's global routing");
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

    test("all hosts follow the documented order, stop at STOP and run marked commands", () => {
        for (const host of ["claude", "codex", "agy"]) {
            const output = genPlanMode(2, host);
            expect(output).toContain("When the user invokes a skill in plan mode");
            expect(output).toContain("follow the skill's instructions in their documented order.");
            expect(output).toContain("At a STOP point, stop immediately and leave plan mode active.");
            expect(output).toContain('Run commands marked "PLAN MODE EXCEPTION — ALWAYS RUN" as directed.');
        }
    });

    test("all hosts exit after the required pre-exit work or at the user's request", () => {
        const when = "only after you complete the steps and checks the skill requires before exit and obtain the required approvals, or when the user asks to cancel the skill or leave plan mode.";
        for (const tier of [1, 2]) {
            expect(genPlanMode(tier)).toContain(`Call ExitPlanMode ${when}`);
            for (const host of ["codex", "agy"]) {
                const output = genPlanMode(tier, host);
                expect(output).toContain(`End plan mode according to this host's rules ${when}`);
                expect(output).not.toContain("ExitPlanMode");
            }
        }
    });

    test("tier two uses the shared question format and tier one respects session authority", () => {
        for (const host of ["claude", "codex", "agy"]) {
            expect(genPlanMode(2, host)).toContain("For questions, follow AskUserQuestion Format.");
            const first = genPlanMode(1, host);
            expect(first).toContain("In an interactive session, ask in chat and wait for the user's reply.");
            expect(first).toContain("In a spawned session, do not send a chat question. Take the recommended option only within the authority the user gave you. Leave any decision that needs the user's own approval pending.");
            expect(first).not.toContain("AskUserQuestion Format");
        }
    });
});
