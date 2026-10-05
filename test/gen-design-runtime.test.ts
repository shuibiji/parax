/**
 * @fileoverview 验证设计生成器的后端、消费方、反馈和独立意见分支
 */
import {describe, expect, test} from "bun:test";
import type {BuildContext} from "../scripts/resolvers";
const ctx: BuildContext = {skillName: "plan-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin"};
import {genDesignRuntime, genDesignSetup, genDesignShotgunLoop, genDesignOutsideVoices, genUXPrinciples} from "../scripts/resolvers/gen-design-runtime.ts";

describe("gen-design-runtime", () => {

    test.each([undefined, "", "other", "constructor"])("rejects runtime mode %s", (mode) => {
        expect(() => genDesignRuntime(ctx, mode)).toThrow("DESIGN_RUNTIME requires");
    });
    test.each(["consultation", "shotgun"])("%s composes existing setup and loop", (mode) => {
        expect(genDesignRuntime(ctx, mode)).toBe(`${genDesignSetup(ctx)}\n\n${genDesignShotgunLoop(ctx)}`);
    });
    test("keeps the imagegen backend on both hosts", () => {
        expect(genDesignSetup(ctx)).toContain("parax-design.ts imagegen");
        const output = genDesignSetup({...ctx, hostName: "codex"});
        expect(output).toContain("current Codex host's `$imagegen`");
        expect(output).not.toContain("parax-design.ts imagegen");
    });
    test("only Shotgun may remove an explicitly rejected failed item", () => {
        expect(genDesignSetup({...ctx, skillName: "design-shotgun"})).toContain("Only after explicit user agreement");
        expect(genDesignSetup({...ctx, skillName: "design-consultation"})).toContain("A/B/C must all succeed");
    });
    test.each(["design-shotgun", "design-consultation", "plan-design-review"])("%s retains feedback identity and applicable Taste", (skillName) => {
        const output = genDesignShotgunLoop({...ctx, skillName});
        expect(output).toContain('feedback read "$_DESIGN_DIR" "$BOARD_ID"');
        expect(output).toContain("ratings keys must exactly match");
        expect(output).toContain("Use AskUserQuestion to confirm before saving");
        expect(output.includes("taste approved")).toBe(skillName !== "plan-design-review");
        expect(output.includes("taste rejected")).toBe(skillName !== "plan-design-review");
    });
    test.each(["design-review", "design-consultation", "plan-design-review"])("%s has no outside-voice block on Codex", (skillName) => {
        expect(genDesignOutsideVoices({...ctx, skillName, hostName: "codex"})).toBe("");
    });
    test("running-page review checks frontend source and preserves browser evidence", () => {
        const output = genDesignOutsideVoices({...ctx, skillName: "design-review"});
        expect(output).toContain("Independent Frontend Source Check");
        expect(output).toContain("cannot replace Browser evidence");
        expect(output).toContain("write-design-outside-voices");
    });
    test("optional design voices preserve the current temporary directory", () => {
        const output = genDesignOutsideVoices({...ctx, skillName: "design-consultation"});
        expect(output).toContain('${TMPDIR:-/tmp}/parax-design-check.XXXXXXXX');
        expect(output).toContain("If declined, continue to the proposal without a check log");
    });
    test("UX principles include visible navigation and touch targets", () => {
        const output = genUXPrinciples();
        expect(output).toContain("Keep navigation visible");
        expect(output).toContain("at least 44px");
    });
});
