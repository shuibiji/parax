/**
 * @fileoverview 验证 CASE 场景与正式 Plan 中准确批准图片路径的对应关系
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, dirname, join} from "node:path";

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

    test("published and staged snapshots check the same Plan's complete approved image set", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-case-snapshot-"));
        roots.push(root);
        const env = {...process.env, HOME: join(root, "home"), PARAX_STATE_ROOT: join(root, "state")};
        mkdirSync(env.HOME);
        const initialized = Bun.spawnSync(["git", "init", "-q", "-b", "main", root], {
            cwd: root, env, stdout: "pipe", stderr: "pipe",
        });
        expect(initialized.exitCode, initialized.stderr.toString()).toBe(0);
        const planPath = join(env.PARAX_STATE_ROOT, "projects", basename(root), "tester--main-plan-20261017-120000.md");
        mkdirSync(dirname(planPath), {recursive: true});
        const cli = join(import.meta.dir, "..", "bin", "parax-plan.ts");
        /**
         * 运行隔离计划的读取或修订命令
         * @param args 命令参数
         */
        const run = (...args: string[]) => Bun.spawnSync([process.execPath, cli, ...args], {
            cwd: root, env, stdout: "pipe", stderr: "pipe",
        });
        const content = replaceApprovedMockups(`# Plan\n\n## Problem Statement\nShow the dashboard.\n\n## PARAX CASE REPORT\n\n${WITH_TARGETS}`, {
            mockups: [READY, EMPTY].map((path, index) => ({screen: `Dashboard ${index + 1}`, path, direction: "Compact", notes: "Show the requested state"})),
        });
        writeFileSync(planPath, content);
        const prepared = run("prepare-revision", planPath);
        expect(prepared.exitCode, prepared.stderr.toString()).toBe(0);
        const stagedPath = prepared.stdout.toString().split("\n").find((line) => line.startsWith("PLAN_TEMP="))!.slice("PLAN_TEMP=".length);
        for (const [command, path] of [["read-published", planPath], ["read-revision", stagedPath]]) {
            const valid = run(command!, path!);
            expect(valid.exitCode, valid.stderr.toString()).toBe(0);
            expect(JSON.parse(valid.stdout.toString()).approvedMockups.map((mockup: {path: string}) => mockup.path))
                .toEqual([READY, EMPTY]);
            for (const [body, diagnostic] of [
                [content.replace(`<!-- parax-visual-target: ${READY} -->`, `<!-- parax-visual-target: ${CHECKOUT} -->`), "references unknown visual target"],
                [content.replace(`<!-- parax-visual-target: ${EMPTY} -->\n`, ""), "Approved visual target has no CASE scenario"],
            ]) {
                writeFileSync(path!, body!);
                const invalid = run(command!, path!);
                expect(invalid.exitCode, invalid.stdout.toString()).toBe(2);
                expect(invalid.stderr.toString()).toContain("INVALID_CASE_VISUAL_TARGET:");
                expect(invalid.stderr.toString()).toContain(diagnostic!);
            }
            writeFileSync(path!, content);
        }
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
