/**
 * @fileoverview 验证规划复核共享协议的宿主、阶段和结果分支
 */
import {describe, expect, test} from "bun:test";
import type {BuildContext} from "../scripts/resolvers";
import {genPlanningVoicePass, genPlanningVoicePreflight, PLANNING_VOICE_PHASES, PLANNING_VOICE_SOURCE} from "../scripts/resolvers/gen-planning-voice-protocol.ts";

const ctx: BuildContext = {skillName: "autoplan", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin"};

describe("planning voice protocol", () => {
    test("Claude preflight respects the switch and probe exitCode", () => {
        const output = genPlanningVoicePreflight(ctx);
        expect(output).toContain("If `disabled`, do not probe or invoke Codex");
        expect(output).toContain("parse its JSON\n  `exitCode`");
        expect(output).toContain("Never infer availability from the `available` field alone");
    });
    test("engineering preflight skips the whole pass when disabled", () => {
        const output = genPlanningVoicePreflight({...ctx, skillName: "plan-eng-review"});
        expect(output).toContain("skip this entire Outside Voice section");
        expect(output).toContain("Do not probe, dispatch Claude, or write an outside record");
        expect(output).toContain("`exitCode`");
        expect(output).not.toContain("Keep the Claude subagent only");
    });
    test("engineering describes one Codex attempt with Claude only as fallback", () => {
        const output = genPlanningVoicePass({...ctx, skillName: "plan-eng-review"}, "plan-eng-review");
        const codex = output.indexOf('parax-codex.ts run review high < "$OUTSIDE_VOICE_PROMPT_FILE"');
        const fallback = output.indexOf("Only if Codex is unavailable or its attempt fails");
        expect(codex).toBeGreaterThan(-1);
        expect(fallback).toBeGreaterThan(codex);
        expect(output).toContain("Do not dispatch Claude after a usable Codex result");
        expect(output).toContain("same prompt");
        expect(output).toContain("300000ms");
        expect(output).toContain("source: codex-only");
        expect(output).toContain("source: subagent-only");
        expect(output).toContain("both consensus counts are zero");
        expect(output).not.toContain("perspective: blind");
        expect(output).not.toContain("## Contextual Review Context");
    });
    test("engineering protocol emits no outside step on the Codex host", () => {
        const own = {...ctx, skillName: "plan-eng-review", hostName: "codex"};
        expect(genPlanningVoicePreflight(own)).toBe("");
        expect(genPlanningVoicePass(own, "plan-eng-review")).toBe("");
    });
    test.each([...PLANNING_VOICE_PHASES])("Claude composes blind then contextual evidence for %s", (phase) => {
        const output = genPlanningVoicePass(ctx, phase);
        const blind = output.indexOf("Invoke the blind reviewer");
        const contextual = output.indexOf("When preflight made Codex available, write");
        expect(blind).toBeGreaterThan(-1);
        expect(contextual).toBeGreaterThan(blind);
        for (const source of Object.values(PLANNING_VOICE_SOURCE)) {
            expect(output).toContain(`source: ${source}`);
        }
        expect(output).toContain("Do not include the blind reviewer's output");
        expect(output).toContain("With one usable outside voice, consensus is N/A");
    });
    test.each([...PLANNING_VOICE_PHASES])("Codex downgrades the shared pass for %s", (phase) => {
        const output = genPlanningVoicePass({...ctx, hostName: "codex"}, phase);
        expect(output).toContain("[external-claude-unavailable]");
        expect(output).toContain("consensus_confirmed: 0");
        expect(output).not.toContain("Agent tool, foreground");
    });
    test("standalone Plan Review uses one Codex result with Claude only on failure", () => {
        const own = {...ctx, skillName: "plan-review", hostName: "claude"};
        expect(genPlanningVoicePreflight(own)).toContain("skip this entire Outside Voice section");
        const output = genPlanningVoicePass(own, "plan-review");
        expect(output).toContain("[PLAN TRUNCATED TO FIRST 30KB]");
        expect(output).toContain("Do not dispatch Claude after a usable Codex result");
        expect(output).toContain("same prompt from the same file");
        expect(output).toContain("both consensus counts are zero");
        expect(output).toContain("300000ms");
        expect(output).not.toContain("parax-plan-review-voices.ts");
        expect(output).not.toContain("TaskOutput");
    });
    test("standalone Plan Review omits outside voices on the Codex host", () => {
        const own = {...ctx, skillName: "plan-review", hostName: "codex"};
        expect(genPlanningVoicePreflight(own)).toBe("");
        expect(genPlanningVoicePass(own, "plan-review")).toBe("");
    });
    test("Case preserves the later full primary review in the single-host branch", () => {
        const output = genPlanningVoicePass({...ctx, hostName: "codex"}, "plan-case-review");
        expect(output).toContain("subsequent complete behavioral primary review");
        expect(output).toContain("this pass does not finish it");
        expect(output).toContain("source: unavailable");
    });
    test("Case keeps complete current independent inputs and its existing dual review", () => {
        const output = genPlanningVoicePass(ctx, "plan-case-review");
        expect(output).toContain("latest strict Plan revision");
        expect(output).toContain("same independent CASE candidate body");
        expect(output).toContain("never obtain CASE from an embedded Plan node");
        expect(output).toContain("blind and contextual outside voices");
        expect(output).toContain("complete behavioral primary review follows it");
        expect(output).toContain("only preparation observations, actual decisions");
        expect(output).toContain("state that no outside opinion was obtained");
        expect(output).toContain("do not claim that the primary review is already complete");
        expect(output).not.toContain("The inline work is the primary review");
        expect(output).not.toContain("the primary structure, coverage");
    });
});
