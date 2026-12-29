/**
 * @fileoverview 验证 Ship 版本步骤和共享清单步骤编号的接线
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const ship = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");

/**
 * 提取 Ship 的版本升级步骤
 * @returns 版本升级步骤正文
 */
function versionStep(): string {
    const from = ship.indexOf("## Step 12: Version bump");
    expect(from).toBeGreaterThan(-1);
    const to = ship.indexOf("\n## ", from + 10);
    return ship.slice(from, to > -1 ? to : undefined);
}

describe("Ship version step", () => {
    test("uses lowercase level labels accepted by the CLI", () => {
        const step = versionStep();
        for (const level of ["patch", "minor", "major"]) {
            expect(step).toContain(`\`${level}\``);
        }
    });

    test("keeps ordinary pre-release Ship separate from first publication and later bump decisions", () => {
        const step = versionStep();
        const gate = step.indexOf("ordinary Ship keeps the actual current version");
        expect(gate).toBeGreaterThan(-1);
        expect(step.indexOf('parax-version-bump.ts" classify')).toBeGreaterThan(gate);
        expect(step).toMatch(/first release preparation uses `1\.0\.0`/i);
        for (const action of ["classify", "write", "repair"]) {
            expect(step.split("\n").some((line) => line.includes(`parax-version-bump.ts" ${action}`)
                && line.includes('--manifest "<repo-relative-path>"'))).toBe(true);
        }
    });

    test("reports the actual artifact and values for lock-only drift", () => {
        const branch = versionStep().split("- **DRIFT_UNEXPECTED**")[1]!.split("2. **Decide")[0]!;
        expect(branch).toContain("**STOP**");
        expect(branch).toContain("mismatching path and values");
        expect(branch).toContain("existing npm locks");
    });
});

describe("shared checklist step numbers", () => {
    test("does not present a Review step number as a Ship step", () => {
        const preMerge = readFileSync(
            join(ROOT, "skills/ship/sections/pre-merge-review.md"),
            "utf8",
        );
        expect(preMerge).toMatch(/Fix-First Heuristic in the file read in Step 9 item 1/);
        for (const line of preMerge.split("\n")) {
            if (!line.includes("Step 2.3")) {
                continue;
            }
            expect(line, `Ship line uses the Review step number as its own: ${line.trim()}`)
                .toMatch(/\/review/);
        }
    });
});
