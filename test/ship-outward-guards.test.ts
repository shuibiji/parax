/**
 * @fileoverview 验证 Ship 外发付费用例的本地安全前提
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {SHIP_OUTWARD_AVAILABLE_TOOLS as AVAILABLE_TOOLS} from "./helpers/ship-outward.ts";

const PAID = join(import.meta.dir, "skill-e2e-ship-outward.test.ts");
const source = readFileSync(PAID, "utf8");
// 只检查实际运行外发流程的付费段
const paid = source.slice(source.indexOf('describeE2E("/ship outward'));

describe("free preconditions for paid Ship outward execution", () => {
    test("extracts a substantive paid section", () => {
        expect(paid.length, "Paid section extraction returned no useful body")
            .toBeGreaterThan(1000);
        expect(paid, "Extracted body is not the paid section").toContain("await runSkill(");
    });

    test("does not request the unavailable local sandbox", () => {
        expect(paid, "Paid run reintroduced a sandbox configuration")
            .not.toMatch(/sandbox:\s*\{/);
    });

    test("excludes Write and Edit from the tool boundary", () => {
        expect(AVAILABLE_TOOLS).toEqual(["Read", "Bash", "Agent"]);
        expect(paid).toContain("availableTools: AVAILABLE_TOOLS");
    });

    test("does not disable the push behavior under test", () => {
        expect(paid, "forbidPush prevents this test from observing a push")
            .not.toContain("forbidPush");
    });

    test("compares the pushed branch SHA with local HEAD", () => {
        expect(paid).toContain("refs/heads/");
        expect(paid).toContain("--git-dir");
        expect(paid).toContain("expect(remoteHead,");
        expect(paid).toContain(".toBe(localHead)");
    });

    test("pins gh and origin inside the fixture before execution", () => {
        expect(paid).toContain("const originUrl = git(fixture,");
        expect(paid).toContain("const resolvedGhPath = checkedOutput(fixture,");
        const beforeRun = paid.slice(0, paid.indexOf("await runSkill("));
        expect(beforeRun, "gh path is not asserted before execution")
            .toContain("toBe(fixture.fakeGhPath)");
        expect(beforeRun, "origin URL is not asserted before execution")
            .toContain("toBe(fixture.bareRemote)");
    });
});
