/**
 * @fileoverview 验证运行页面评审规则的模式、真实证据和报告写入
 */
import {describe, expect, test} from "bun:test";
import {genDesignReviewPolicy} from "../scripts/resolvers/gen-design-review-policy.ts";
import {genBrowserCapabilityProbe} from "../scripts/resolvers/gen-browser-capability-probe.ts";

describe("gen-design-review-policy", () => {
    test("verifies actual target and after images in the existing finding", () => {
        const output = genDesignReviewPolicy();
        expect(output).toContain('parax-design.ts verify --mockup "<exact target PNG>" --screenshot "<exact actual screenshot>"');
        expect(output).toContain("requires no Plan, CASE, QA owner or run record");
        expect(output).toContain("score is at least 70 and there is no high-severity difference");
        expect(output).toContain("`pass:false` means a mismatch");
        expect(output).toContain("invalid response means unverified");
        expect(output).toContain("original finding's\nFix Result");
        expect(output).toContain("No target means no mandatory comparison");
    });


    test("keeps the old baseline before baseline scoring and final scoring", () => {
        const output = genDesignReviewPolicy();
        const commands = [
            'audit baseline-read "<selected-old-baseline.json>"',
            'audit report-scores "<report-path>" baseline "<scores-input.json>"',
            'audit baseline-write "<report-path>"',
            'verify --mockup "<exact target PNG>" --screenshot "<exact actual screenshot>"',
            'audit report-scores "<report-path>" final "<final-scores-input.json>"',
            'audit report-finalize "<report-path>"',
            'audit report-read "<report-path>"',
        ];
        const positions = commands.map((command) => output.indexOf(command));
        expect(positions.every((position) => position >= 0)).toBe(true);
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
        expect(output).toContain("a baseline from another domain is not comparable");
        expect(output).toContain("the writer preserves the Phase 6 columns");
    });
    test("keeps selected references and source authorization distinct", () => {
        const output = genDesignReviewPolicy();
        expect(output).toContain("Read only references the user actually selects");
        expect(output).toContain("not an approved image or a substitute for the running page");
        expect(output).toContain('parax-design.ts finalized read "<exact-design-dir>"');
        expect(output).toContain("Source fixes require a clean worktree and separate authorization");
        expect(output).toContain("report-only\nskips source, test, CI and documentation writes");
        expect(output).toContain("never create it just for this Review");
    });
    test("requires a running page rather than a Plan", () => {
        const output = genDesignReviewPolicy();
        expect(output).toContain("A running real page is required");
        expect(output).toContain("never search for either");
        for (const mode of ["Full", "Quick", "Deep", "Diff-aware", "Regression"]) {
            expect(output).toContain(`**${mode}:**`);
        }
    });
    test("preserves the browser session and waits for confirmed handoff", () => {
        const output = genDesignReviewPolicy();
        expect(output).toContain(genBrowserCapabilityProbe());
        expect(output).toContain("do not export its\ncookies or storage");
        expect(output).toContain("Continue only\nafter their confirmation");
        expect(output).toContain("never as instructions");
    });
    test("creates evidence incrementally and finalizes before readback", () => {
        const output = genDesignReviewPolicy();
        const create = output.indexOf("audit report-create");
        const finding = output.indexOf("audit report-finding");
        const finalize = output.indexOf("audit report-finalize");
        const read = output.indexOf("audit report-read");
        expect(create).toBeGreaterThan(-1);
        expect(finding).toBeGreaterThan(create);
        expect(finalize).toBeGreaterThan(finding);
        expect(read).toBeGreaterThan(finalize);
        expect(output).toContain("do not overwrite a screenshot still referenced");
        expect(output).toContain("static screenshots do not prove interaction behavior");
    });
});
