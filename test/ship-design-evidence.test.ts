/**
 * @fileoverview 核对两种宿主的静态设计发现如何进入发布前评审
 */
import {expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {codexSkillPath} from "./helpers/generated-host-products";

const dir = join(import.meta.dir, "../skills/ship");

for (const host of ["claude", "codex"]) {
    test(`${host} sends both design finding types to Fix-First before disposition`, () => {
        const cli = host === "claude";
        const skill = readFileSync(cli ? join(dir, "SKILL.md") : codexSkillPath("ship"), "utf8");
        const tests = cli ? readFileSync(join(dir, "sections/tests.md"), "utf8") : skill;
        expect(tests).toContain("later, run `parax-design.ts audit bootstrap-clear` and re-run.");
        const review = cli ? readFileSync(join(dir, "sections/pre-merge-review.md"), "utf8") : skill;
        const design = cli ? readFileSync(join(dir, "sections/design-review-lite.md"), "utf8") : review;
        const begin = review.indexOf("## Step 9: Pre-Landing Review");
        const designStep = review.indexOf(cli ? "/sections/design-review-lite.md" : "## Step 10: Design Review Lite", begin);
        const disposition = review.indexOf("AUTO-FIX items", designStep);
        expect(begin).toBeGreaterThan(-1);
        expect(designStep).toBeGreaterThan(begin);
        expect(disposition).toBeGreaterThan(designStep);
        const section = design.slice(design.indexOf("## Step 10:"), design.indexOf("\n---", design.indexOf("## Step 10:")));
        expect(section).toMatch(/AUTO-FIX and ASK/);
        expect(section).toMatch(/ASK.*fix-or-accept/);
        expect(skill).toContain("audit report-read <exact-report>");
        expect(skill).not.toContain("parax-visual-compare.ts check-current");
    });
}
