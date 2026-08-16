import {describe, expect, test} from "bun:test";
import {existsSync} from "node:fs";
import {join} from "node:path";
import {SKILL_COVERAGE} from "./helpers/skill-coverage-registry.ts";
import {
    SUPPORT_E2E_CASES,
    SUPPORT_E2E_FILE,
} from "./helpers/support-e2e-cases.ts";

const REPO = join(import.meta.dir, "..");

describe("support workflow execution registration", () => {
    test("four gate cases and one periodic case map to production files and coverage", () => {
        expect(SUPPORT_E2E_CASES.map((entry) => entry.skill).sort()).toEqual([
            "codegraph",
            "codex",
            "learn",
            "parax-upgrade",
            "plan-tune",
        ]);
        expect(SUPPORT_E2E_CASES.filter((entry) => entry.tier === "gate"))
            .toHaveLength(4);
        expect(SUPPORT_E2E_CASES.filter((entry) => entry.tier === "periodic"))
            .toHaveLength(1);
        for (const entry of SUPPORT_E2E_CASES) {
            expect(existsSync(join(REPO, "skills", entry.skill, "SKILL.md")))
                .toBe(true);
            for (const runtimePath of entry.runtimePaths) {
                expect(existsSync(join(REPO, runtimePath))).toBe(true);
            }
            expect(entry.expectedCommands.length).toBeGreaterThan(0);
            expect(entry.forbiddenCommandFragments.length).toBeGreaterThan(0);
            const coverage = SKILL_COVERAGE.find(
                (row) => row.skill === entry.skill,
            );
            expect(coverage?.kind).toBe("external");
            expect(coverage?.externalTest).toBe(SUPPORT_E2E_FILE);
            expect(coverage?.tier).toBe(entry.tier);
        }
    });
});
