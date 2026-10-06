/**
 * @fileoverview 验证规划外部复核的阶段装配和审计责任
 */
import {describe, expect, test} from "bun:test";
import type {BuildContext} from "../scripts/resolvers";
import {genOutsideVoice} from "../scripts/resolvers/gen-outside-voice.ts";

const ctx: BuildContext = {skillName: "plan-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin"};

describe("outside voice generator", () => {
    test.each(["claude", "codex"])("Plan Review on %s uses the closed-evidence runner", (hostName) => {
        const output = genOutsideVoice({...ctx, hostName});
        expect(output).toContain(`parax-plan-review-voices.ts high ${hostName}`);
        expect(output).toContain("latest strict readback");
        expect(output).toContain("Apply only accepted changes");
        expect(output).toContain("Set `outsideVoice` to `null`");
        expect(output).toContain("Phase 6 strict transaction");
        expect(output).not.toContain('"type":"outside-voice"');
    });
    test("engineering review records its real result except under Autoplan", () => {
        const output = genOutsideVoice({...ctx, skillName: "plan-eng-review"});
        expect(output).toContain('"phase":"plan-eng-review"');
        expect(output).toContain('"plan":"<basename>"');
        expect(output).toContain('"findings":N');
        expect(output).toContain('"source":"codex-only|subagent-only"');
        expect(output).toContain('"consensus_confirmed":0,"consensus_disagree":0');
        expect(output).toContain("If no outside result is usable, do not write this record");
        expect(output).not.toContain('"source":"codex+subagent');
        expect(output).toContain("When running under autoplan");
        expect(output).toContain("No document write");
        expect(output).toContain("Immediately execute the shared TODO policy");
    });
    test("engineering Outside Voice is absent on the Codex host", () => {
        expect(genOutsideVoice({...ctx, skillName: "plan-eng-review", hostName: "codex"})).toBe("");
    });
    test("unsupported consumers fail construction", () => {
        expect(() => genOutsideVoice({...ctx, skillName: "review"})).toThrow("OUTSIDE_VOICE");
    });
});
