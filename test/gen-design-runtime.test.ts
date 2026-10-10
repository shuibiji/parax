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
        expect(output.includes("taste approved")).toBe(skillName === "design-shotgun");
        expect(output.includes("taste rejected")).toBe(skillName === "design-shotgun");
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
    test.each(["design-shotgun", "design-consultation", "plan-design-review"])("%s marks unavailable inspection without claiming quality", (skillName) => {
        const output = genDesignSetup({...ctx, skillName});
        expect(output).toContain('use `pass:true` with an explicit skipped warning in `issues`; continuation proves no image quality.');
        expect(output).toContain('Use `{"pass":false,"issues":"<concrete issue>"}` for a failed inspection');
        expect(output).toContain("A file left by an earlier call is not proof of this call's success");
        expect(output).toContain("Revisit starts from its explicitly confirmed and checked existing image list, without initial generation");
    });
    test.each(["design-shotgun", "design-consultation", "plan-design-review"])("%s retains the current request and confirms same-Board reload", (skillName) => {
        const output = genDesignShotgunLoop({...ctx, skillName});
        const consume = output.indexOf("consume and delete only the current request after retaining its full");
        const remove = output.indexOf('rm -- "$_DESIGN_DIR/feedback-pending.json"');
        const regenerate = output.indexOf("Merge confirmed feedback into each complete brief");
        const compare = output.indexOf('parax-design.ts compare \\\n  --images "$_DESIGN_IMAGES" --output "$_DESIGN_DIR/design-board.html" || exit $?');
        const reload = output.indexOf("parax-design.ts board reload");
        expect(consume).toBeGreaterThan(-1);
        expect(remove).toBeGreaterThan(consume);
        expect(regenerate).toBeGreaterThan(remove);
        expect(compare).toBeGreaterThan(regenerate);
        expect(reload).toBeGreaterThan(compare);
        expect(output).toContain("A direct regeneration reply has no file to delete");
        expect(output).toContain("retain the same source analysis, regenerate serially at the same retained target paths");
        expect(output).toContain('Reload must return confirmed `{"reloaded":true}` before opening the same URL');
        expect(output).toContain("A refused or unconfirmed\nreload stops; do not replay it");
        expect(output).toContain("without another reload or generation");
    });
    test.each(["design-shotgun", "design-consultation", "plan-design-review"])("%s preserves completed images and writes after a later failure", (skillName) => {
        const setup = genDesignSetup({...ctx, skillName});
        const loop = genDesignShotgunLoop({...ctx, skillName});
        expect(setup).toContain("Later failure does not undo earlier\nsuccessful images");
        expect(setup).toContain("An older Board's embedded images do\nnot establish the current disk contents");
        expect(loop).toContain("If a writer succeeded and only readback is unfinished, run that reader rather than replaying\nthe writer");
        expect(loop).toContain("An unconfirmed write result is not permission to repeat it");
        expect(loop).toContain('approval write "$_DESIGN_DIR" "$DESIGN_APPROVAL_INPUT"');
        expect(loop).toContain('approval read "$_DESIGN_DIR"');
        expect(loop.indexOf('approval write "$_DESIGN_DIR" "$DESIGN_APPROVAL_INPUT"')).toBeLessThan(loop.indexOf('approval read "$_DESIGN_DIR"'));
        if (skillName === "design-shotgun") {
            expect(loop).toContain("If the write succeeded, finish only `taste show`");
            expect(loop).toContain("Reading an existing approval as input does\nnot record another approval session");
        }
    });
    test("Board fallback is limited to server startup and malformed feedback stops", () => {
        const output = genDesignShotgunLoop({...ctx, skillName: "design-shotgun"});
        expect(output).toContain("Capacity, active-version conflicts, invalid discovery, and HTML or\npublication errors stop at their actual failure");
        expect(output).toContain("If the Board server cannot start, Read the actual images");
        expect(output).toContain("It strictly parses other-Board files before ignoring them");
        expect(output).toContain("A bad\nfile stops the loop");
        expect(output).toContain("Otherwise keep\n  waiting. A direct reply needs no feedback file");
        expect(output).toContain("Non-selection, low ratings, failed images, and regeneration do not by themselves mean rejection");
    });
    test("UX principles include visible navigation and touch targets", () => {
        const output = genUXPrinciples();
        expect(output).toContain("Keep navigation visible");
        expect(output).toContain("at least 44px");
    });
});
