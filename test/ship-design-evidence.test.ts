/**
 * @fileoverview 核对三种宿主的交付基线、计划审计和静态设计评审
 */
import {expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {agySkillText, codexSkillPath} from "./helpers/generated-host-products";

const dir = join(import.meta.dir, "../skills/ship");

for (const host of ["claude", "codex", "agy"]) {
    const cli = host === "claude";
    const skill = host === "agy" ? agySkillText("ship") : readFileSync(cli ? join(dir, "SKILL.md") : codexSkillPath("ship"), "utf8");

    test(`${host} uses the merged base and passes the selected Plan snapshot to the audit`, () => {
        const merge = skill.slice(skill.indexOf("## Step 3: Merge"));
        expect(merge).toContain("set `<comparison-ref>` to `refs/remotes/origin/<base>`");
        expect(merge).toContain("Keep `<base>` as the short branch name");
        for (const [name, step] of [["test-coverage", 7], ["changelog", 13], ["pr-body", 19]] as const) {
            const section = cli ? readFileSync(join(dir, `sections/${name}.md`), "utf8")
                : skill.slice(skill.indexOf(`## Step ${step}:`), skill.indexOf(`## Step ${step + 1}:`));
            expect(section).toContain(`## Step ${step}:`);
            expect(section).toContain("remote base merged in Step 3");
            expect(section).toContain(name === "test-coverage" ? "git diff <comparison-ref>...HEAD" : "git log <comparison-ref>..HEAD");
        }
        expect(skill).toContain("`PLAN_PATH` is the selected `parax-plan://<slug>/<plan_key>` reference");
        expect(skill).toContain("`readPlanCase` receipt (including `null`)");
        expect(skill).toContain("For a found CASE, retain the returned `path` and complete `body`");
        const audit = cli ? readFileSync(join(dir, "sections/plan-completion.md"), "utf8") : skill;
        expect(audit).toContain("`<PLAN_PATH>`");
        expect(audit).toContain("`<PLAN_SNAPSHOT>`");
        expect(audit).toContain('read-published "$PLAN_PATH"');
        expect(audit).toMatch(/^## Step 8\.1: Plan Verification$[\s\S]*^## Bounded Ship QA$/m);
    });

    test(`${host} sends both design finding types to Fix-First before disposition`, () => {
        const tests = cli ? readFileSync(join(dir, "sections/tests.md"), "utf8") : skill;
        const root = cli ? "${PARAX_ROOT}" : `\${PARAX_ROOT:-$HOME/.parax/runtimes/${host}}`;
        expect(tests).toContain(`later, run \`bun "${root}/bin/parax-design.ts" audit bootstrap-clear\` and re-run.`);
        const review = cli ? readFileSync(join(dir, "sections/pre-merge-review.md"), "utf8") : skill;
        const design = cli ? readFileSync(join(dir, "sections/design-review-lite.md"), "utf8") : review;
        const begin = review.indexOf("## Step 9: Pre-Landing Review");
        const designStep = review.indexOf(cli ? "/sections/design-review-lite.md" : "### Step 10: Design Review Lite", begin);
        const disposition = review.indexOf("AUTO-FIX items", designStep);
        expect(begin).toBeGreaterThan(-1);
        expect(designStep).toBeGreaterThan(begin);
        const resume = review.indexOf("## Step 9 (continued)", designStep);
        expect(resume).toBeGreaterThan(designStep);
        expect(disposition).toBeGreaterThan(resume);
        expect(review.indexOf("10. Persist the review result", disposition)).toBeGreaterThan(disposition);
        const section = design.slice(design.indexOf("### Step 10:"), design.indexOf("\n---", design.indexOf("### Step 10:")));
        expect(section).toMatch(/AUTO-FIX and ASK/);
        expect(section).toMatch(/ASK.*fix-or-accept/);
        expect(skill).toContain("audit report-read <exact-report>");
        expect(skill).not.toContain("parax-visual-compare.ts check-current");
    });
}
