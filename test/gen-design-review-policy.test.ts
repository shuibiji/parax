/**
 * @fileoverview 验证运行页面评审规则的模式、真实证据和报告写入
 */
import {describe, expect, test} from "bun:test";
import {genDesignReviewPolicy} from "../scripts/resolvers/gen-design-review-policy.ts";
import {genBrowserCapabilityProbe} from "../scripts/resolvers/gen-browser-capability-probe.ts";

describe("gen-design-review-policy", () => {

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
