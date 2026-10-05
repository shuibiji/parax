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
    test.each(["claude", "codex"])("standalone Plan Review uses the runner on %s", (hostName) => {
        const own = {...ctx, skillName: "plan-review", hostName};
        expect(genPlanningVoicePreflight(own)).toContain("Do not run a separate probe");
        const output = genPlanningVoicePass(own, "plan-review");
        expect(output).toContain(`parax-plan-review-voices.ts high ${hostName}`);
        expect(output).toContain("[PLAN TRUNCATED TO FIRST 30KB]");
        expect(output).toContain("both consensus counts are zero");
        expect(output).toContain(hostName === "claude" ? "TaskOutput" : "synchronously");
    });
});
