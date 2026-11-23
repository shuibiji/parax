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
            expect(output).toContain("Every AskUserQuestion the skill fires is the workflow operating within plan mode, not a violation of it");
            expect(output).toContain("any AskUserQuestion variant (`mcp__*__AskUserQuestion` or native) satisfies plan mode's end-of-turn requirement");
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

    test("tier two points to the question format fallback", () => {
        const output = genPlanMode(2);
        expect(output).toContain("follow the AskUserQuestion Format failure fallback; its prose fallback also satisfies plan mode's end-of-turn requirement.");
        expect(output).not.toContain("SESSION_KIND");
    });

    test("tier one spells out the fallback in order: auto-decide, pending, one retry, session branch", () => {
        const output = genPlanMode(1);
        const autoDecide = output.indexOf("use that option without retrying or asking in prose");
        const pending = output.indexOf("If you have no answer and the question may already have been shown, keep it pending and wait. Do not retry or ask again in prose.");
        const retry = output.indexOf("If the call returns an error or no result and you know the question was not shown, retry the same call once");
        const branch = output.indexOf("If AskUserQuestion is unavailable or the retry fails without showing the question, use `SESSION_KIND`.");
        expect(output).toContain("`[plan-tune auto-decide] <id> → <option>`");
        expect(autoDecide).toBeGreaterThan(-1);
        expect(pending).toBeGreaterThan(autoDecide);
        expect(retry).toBeGreaterThan(pending);
        expect(branch).toBeGreaterThan(retry);
        expect(output.split("retry the same call once").length).toBe(2);
        expect(output).toContain("Use any answer the retry returns. If it returns no answer but may have shown the question, keep waiting.");
        expect(output).toContain("In a `spawned` session, choose the recommended option and continue.");
        expect(output).not.toContain("headless");
    });

    test("tier one prose question carries the explanation, recommendation, scores, reply instruction and destructive confirmation", () => {
        const output = genPlanMode(1);
        expect(output).toContain("In an `interactive` session, ask in prose and wait for the user's reply.");
        expect(output).toContain("Explain the issue, list the options, and say which you recommend and why.");
        expect(output).toContain("Give each option a `Completeness: X/10` score if the options differ in coverage; if they differ in kind, say so instead.");
        expect(output).toContain("Ask the user to reply with the option letter.");
        expect(output).toContain("explain what cannot be undone and ask the user to type the exact option letter or word. If the reply is vague, keep the choice unconfirmed and ask which option the user meant.");
        expect(output).toContain("The prose question satisfies plan mode's end-of-turn requirement.");
    });
});
