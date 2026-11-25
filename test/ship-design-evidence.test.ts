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
        const review = cli ? readFileSync(join(dir, "sections/pre-merge-review.md"), "utf8") : skill;
        const design = cli ? readFileSync(join(dir, "sections/design-review-lite.md"), "utf8") : review;
        const begin = review.indexOf("## Step 9: Pre-Landing Review");
        const designStep = review.indexOf(cli ? "/sections/design-review-lite.md" : "## Step 10: Design Review Lite", begin);
        const disposition = review.indexOf("6. **Auto-fix all AUTO-FIX items", designStep);
        expect(begin).toBeGreaterThan(-1);
        expect(designStep).toBeGreaterThan(begin);
        expect(disposition).toBeGreaterThan(designStep);
        expect(design).toContain("both AUTO-FIX and ASK findings with concrete evidence");
        expect(design).toContain("leave ASK to the user's fix-or-accept decision");
        expect(design).toContain("recommendations, not confirmed defects");
        expect(skill).toContain("audit report-read <exact-report>");
        expect(skill).not.toContain("parax-visual-compare.ts check-current");
    });
}
