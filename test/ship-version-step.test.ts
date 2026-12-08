/**
 * @fileoverview 验证 Ship 版本步骤和共享清单步骤编号的接线
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genReviewParallelChecklists} from "../scripts/resolvers/gen-review-parallel-checklists";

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
        for (const level of ["PATCH", "MINOR", "MAJOR"]) {
            expect(step, `Uppercase ${level} label could be copied into the CLI`)
                .not.toContain(`**${level}**`);
        }
        for (const level of ["patch", "minor", "major"]) {
            expect(step).toContain(`\`${level}\``);
        }
        expect(step).not.toContain("`micro`");
    });

    test("keeps ordinary pre-release Ship separate from first publication and later bump decisions", () => {
        const step = versionStep();
        const gate = "Until ParaX first publishes successfully to GitHub Releases, ordinary Ship keeps the actual current version as `NEW_VERSION` and goes straight to CHANGELOG.";
        expect(step).toContain(gate);
        expect(step.indexOf(gate)).toBeLessThan(step.indexOf('parax-version-bump.ts" classify'));
        expect(ship).toContain("Publishing ParaX to GitHub Releases requires separate final approval; its first release is `1.0.0`. Publishing an npm package in another project still requires separate final approval.");
        expect(step).toContain("First release preparation uses `1.0.0`");
        expect(step).toContain("publishing it to GitHub Releases requires separate final approval");
        expect(step).toContain("500 lines or more, ask the user to choose `patch` or `minor`");
    });

    test("assigns the version variable passed to the queue tool", () => {
        const step = versionStep();
        const passed = step.match(/--current-version "\$(\w+)"/);
        expect(passed, "--current-version argument is missing").not.toBeNull();
        const name = passed![1];
        expect(step, `$${name} is passed without a ${name}= assignment`)
            .toContain(`${name}="$`);
    });

    test("reports the actual artifact and values for lock-only drift", () => {
        const branch = versionStep().split("- **DRIFT_UNEXPECTED**")[1]!.split("2. **Decide")[0]!;
        expect(branch).toContain("**STOP**");
        expect(branch).toContain("mismatching path and values");
        expect(branch).toContain("existing npm locks");
        expect(branch).not.toContain("a manual edit bypassed /ship");
    });

    test("does not classify usage errors as offline failures", () => {
        const step = versionStep();
        expect(step).toContain("-eq 2");
        expect(step).toMatch(/usage error/i);
    });
});

describe("shared checklist step numbers", () => {
    test("renders the correct number for each consumer", () => {
        const forReview = genReviewParallelChecklists("review");
        const forShip = genReviewParallelChecklists("ship");
        expect(forReview).toContain("Step 2.3");
        expect(forShip).not.toContain("Step 2.3");
        expect(forShip).toContain("Step 9 item");
        expect(forReview).not.toContain("Step 9 item");
    });

    test("rejects an unregistered consumer during generation", () => {
        expect(() => genReviewParallelChecklists("implement")).toThrow(/unregistered skill/);
    });

    test("does not present a Review step number as a Ship step", () => {
        const preMerge = readFileSync(
            join(ROOT, "skills/ship/sections/pre-merge-review.md"),
            "utf8",
        );
        for (const line of preMerge.split("\n")) {
            if (!line.includes("Step 2.3")) {
                continue;
            }
            expect(line, `Ship line uses the Review step number as its own: ${line.trim()}`)
                .toMatch(/\/review/);
        }
    });
});
