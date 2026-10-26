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

    test("both tiers treat skill questions as part of plan mode and as ending the turn", () => {
        for (const tier of [1, 2]) {
            const output = genPlanMode(tier);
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
        const autoDecide = output.indexOf("a result containing `[plan-tune auto-decide] <id> → <option>` is not a failure, so continue with that option without retrying or switching to prose.");
        const pending = output.indexOf("If the question may already have been shown, keep it pending and wait; do not retry and do not send a prose question.");
        const retry = output.indexOf("If the tool exists, the call errored, and the question was confirmed not shown, retry the same call once; use the answer if one comes back, and keep waiting if the question may have been shown.");
        const branch = output.indexOf("If the tool is absent, or the retry also fails without showing the question, branch on `SESSION_KIND`");
        expect(autoDecide).toBeGreaterThan(-1);
        expect(pending).toBeGreaterThan(autoDecide);
        expect(retry).toBeGreaterThan(pending);
        expect(branch).toBeGreaterThan(retry);
        expect(output.split("retry the same call once").length).toBe(2);
        expect(output).toContain("`spawned` → choose the recommended option; `interactive` → send the question as prose");
        expect(output).not.toContain("headless");
    });

    test("tier one prose question carries the explanation, recommendation, scores, reply instruction and destructive confirmation", () => {
        const output = genPlanMode(1);
        expect(output).toContain("a plain-language explanation of the issue, the recommendation and why, a `Completeness: X/10` score on each choice when the choices differ in coverage (or the note that they differ in kind, not coverage), and how to reply with a choice");
        expect(output).toContain("an irreversible or destructive confirmation needs an explicit typed reply");
        expect(output).toContain("Then stop; the prose question also satisfies plan mode's end-of-turn requirement.");
    });
});
