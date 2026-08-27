/**
 * @fileoverview 验证 CASE 场景与已批准视觉目标的绑定
 */
// Tier: gate · Cost: free · Method: synthetic CASE bodies checked by the production target parser.
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    checkCaseVisualTargets,
    extractCaseVisualTargets,
} from "../lib/case-visual-target.ts";

const WITH_TARGETS = `### S1: Dashboard ready
<!-- parax-visual-target: dashboard-ready -->
Given the user opens the dashboard
When the data finishes loading
Then the summary cards are visible

### S2: Dashboard empty
<!-- parax-visual-target: dashboard-empty -->
Given the account has no records
When the user opens the dashboard
Then the empty state action is visible
`;

const roots: string[] = [];
afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("CASE visual target binding", () => {
    test("binds each scenario to one exact approved run", () => {
        expect(extractCaseVisualTargets(WITH_TARGETS)).toEqual([
            {scenarioId: "S1", runId: "dashboard-ready"},
            {scenarioId: "S2", runId: "dashboard-empty"},
        ]);
        expect(checkCaseVisualTargets(WITH_TARGETS, ["dashboard-ready", "dashboard-empty"]))
            .toEqual([]);
    });

    test("rejects unknown targets and approved targets with no CASE scenario", () => {
        expect(checkCaseVisualTargets(WITH_TARGETS, ["dashboard-ready", "checkout-ready"]))
            .toEqual([
                "S2 references unknown visual target: dashboard-empty",
                "Approved visual target has no CASE scenario: checkout-ready",
            ]);
    });

    test("rejects duplicate markers in one scenario and markers outside a scenario", () => {
        const malformed = `<!-- parax-visual-target: outside -->
### S1: Duplicate
<!-- parax-visual-target: first -->
Given a precondition
When an action occurs
Then an outcome is visible
<!-- parax-visual-target: second -->
`;
        expect(checkCaseVisualTargets(malformed, ["first"])).toEqual([
            "Visual target marker appears outside a CASE scenario: outside",
            "S1 contains more than one visual target marker",
        ]);
    });

    test("keeps plans without approved visual targets on the normal CASE path", () => {
        const plain = `### S1: API response
Given a resource does not exist
When the client requests it
Then the API returns HTTP 404
`;
        expect(extractCaseVisualTargets(plain)).toEqual([]);
        expect(checkCaseVisualTargets(plain, [])).toEqual([]);
    });

    test("the production validator checks mappings against the embedded Plan before publication", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-case-visual-target-"));
        roots.push(root);
        const body = `### S1: Dashboard ready
<!-- parax-visual-target: dashboard-ready -->
Given the user opens the dashboard
When the data finishes loading
Then the summary cards are visible
`;
        /**
         * 构建带 CASE 报告的计划正文
         * @param caseBody CASE 场景正文
         * @returns 完整计划正文
         */
        const plan = (caseBody: string): string => `# Plan

<!-- parax-design-review-run: design-review-1 -->

## Approved Mockups

| Screen/Section | Mockup Path | Run ID | Direction | Notes |
|----------------|-------------|--------|-----------|-------|
| Dashboard | /tmp/dashboard.png | dashboard-ready | Compact | Approved |

## PARAX CASE REPORT

${caseBody}`;
        const path = join(root, "plan.md");
        writeFileSync(path, plan(body));
        const valid = Bun.spawnSync(["bun", join(import.meta.dir, "..", "bin", "parax-case-validate.ts"), path]);
        expect(valid.exitCode).toBe(0);
        expect(valid.stdout.toString()).toContain("VALID_CASE");

        writeFileSync(path, plan(body.replace("<!-- parax-visual-target: dashboard-ready -->\n", "")));
        const missing = Bun.spawnSync(["bun", join(import.meta.dir, "..", "bin", "parax-case-validate.ts"), path]);
        expect(missing.exitCode).toBe(2);
        expect(missing.stderr.toString()).toContain("Approved visual target has no CASE scenario: dashboard-ready");
    });
});
