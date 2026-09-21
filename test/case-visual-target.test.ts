/**
 * @fileoverview 验证 CASE 场景与正式 Plan 中准确批准图片路径的对应关系
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    checkCaseVisualTargets,
    extractCaseVisualTargets,
} from "../lib/case-visual-target.ts";
import {replaceApprovedMockups} from "../lib/plan-artifact.ts";

const READY = "/designs/dashboard-ready-20260908/variant-A.png";
const EMPTY = "/designs/dashboard-empty-20260908/variant-B.png";
const CHECKOUT = "/designs/checkout-20260908/variant-C.png";
const WITH_TARGETS = `### S1: Dashboard ready
<!-- parax-visual-target: ${READY} -->
Given the user opens the dashboard
When the data finishes loading
Then the summary cards are visible

### S2: Dashboard empty
<!-- parax-visual-target: ${EMPTY} -->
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
    test("binds each scenario to one exact approved image path", () => {
        expect(extractCaseVisualTargets(WITH_TARGETS)).toEqual([
            {scenarioId: "S1", path: READY},
            {scenarioId: "S2", path: EMPTY},
        ]);
        expect(checkCaseVisualTargets(WITH_TARGETS, [READY, EMPTY])).toEqual([]);
    });

    test("rejects unknown targets and approved images with no CASE scenario", () => {
        expect(checkCaseVisualTargets(WITH_TARGETS, [READY, CHECKOUT])).toEqual([
            `S2 references unknown visual target: ${EMPTY}`,
            `Approved visual target has no CASE scenario: ${CHECKOUT}`,
        ]);
    });

    test("preserves spaces pipes and backslashes in the exact image path", () => {
        const path = "/designs/dashboard ready-20260908/name\\part|image.png";
        const body = WITH_TARGETS.replace(READY, path);
        expect(extractCaseVisualTargets(body)[0]).toEqual({scenarioId: "S1", path});
        expect(checkCaseVisualTargets(body, [path, EMPTY])).toEqual([]);
    });

    test("rejects relative image paths", () => {
        const body = WITH_TARGETS.replace(READY, "relative.png");
        expect(() => extractCaseVisualTargets(body)).toThrow("Visual target path must be absolute: relative.png");
    });

    test("rejects duplicate markers in one scenario and markers outside a scenario", () => {
        const malformed = `<!-- parax-visual-target: ${CHECKOUT} -->
### S1: Duplicate
<!-- parax-visual-target: ${READY} -->
Given a precondition
When an action occurs
Then an outcome is visible
<!-- parax-visual-target: ${EMPTY} -->
`;
        expect(checkCaseVisualTargets(malformed, [READY])).toEqual([
            `Visual target marker appears outside a CASE scenario: ${CHECKOUT}`,
            "S1 contains more than one visual target marker",
        ]);
    });

    test("keeps plans without approved images on the normal CASE path", () => {
        const plain = `### S1: API response
Given a resource does not exist
When the client requests it
Then the API returns HTTP 404
`;
        expect(extractCaseVisualTargets(plain)).toEqual([]);
        expect(checkCaseVisualTargets(plain, [])).toEqual([]);
    });

    test("the CASE validator checks coverage against the embedded Plan", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-case-visual-target-"));
        roots.push(root);
        const body = `### S1: Dashboard ready
<!-- parax-visual-target: ${READY} -->
Given the user opens the dashboard
When the data finishes loading
Then the summary cards are visible
`;
        const plan = replaceApprovedMockups(`# Plan\n\n## PARAX CASE REPORT\n\n${body}`, {
            mockups: [{screen: "Dashboard", path: READY, direction: "Compact", notes: "Keep the summary visible"}],
        });
        const path = join(root, "plan.md");
        const cli = join(import.meta.dir, "..", "bin", "parax-case-validate.ts");
        writeFileSync(path, plan);
        const valid = Bun.spawnSync([process.execPath, cli, path], {cwd: root});
        expect(valid.exitCode, valid.stderr.toString()).toBe(0);
        expect(valid.stdout.toString()).toContain("VALID_CASE");

        writeFileSync(path, plan.replace(`<!-- parax-visual-target: ${READY} -->\n`, ""));
        const missing = Bun.spawnSync([process.execPath, cli, path], {cwd: root});
        expect(missing.exitCode).toBe(2);
        expect(missing.stderr.toString()).toContain(`Approved visual target has no CASE scenario: ${READY}`);
    });
});
