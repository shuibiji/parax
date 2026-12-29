/**
 * @fileoverview 核对三种宿主的交付基线、计划审计、评审决策和经验刷新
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
        const merge = skill.split("## Step 3: Merge")[1]!.split(cli ? "\n---" : "## Step 4:")[0]!;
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
        const audit = cli ? readFileSync(join(dir, "sections/plan-completion.md"), "utf8") : skill.split("## Step 8:")[1]!.split("## Step 9:")[0]!;
        expect(audit).toContain("`<PLAN_PATH>`");
        expect(audit).toContain("`<PLAN_SNAPSHOT>`");
        expect(audit).toContain('read-published "$PLAN_PATH"');
        expect(audit).toMatch(/^## Step 8\.1: Plan Verification$[\s\S]*^## Bounded Ship QA$/m);
    });

    test(`${host} challenges the release before refreshing learnings without blocking on lookup errors`, () => {
        const step = cli ? readFileSync(join(dir, "sections/adversarial.md"), "utf8")
            : skill.split("## Step 11:")[1]!.split("## Step 12:")[0]!;
        const at = step.indexOf(`--host ${host} run challenge --agent "$REVIEW_AGENT"`);
        expect(at).toBeGreaterThan(0);
        expect(step.indexOf("### Refresh learnings")).toBeGreaterThan(at);
        expect(step.includes("run it only if `REVIEW_AGENT = codex`")).toBe(host !== "codex");
        const refresh = step.split("### Refresh learnings for the headline feature on this branch")[1]!.split(/\n#{2,3} /)[0]!;
        expect(refresh).toContain("continue to the version bump and CHANGELOG steps");
        expect(refresh).toContain("report the actual error");
        expect(refresh).toContain("use none of the failed or partial output");
        expect(refresh).not.toContain("2>/dev/null || true");
        expect(refresh).toContain('parax-learning.ts" search');
        expect(refresh).not.toContain("|| exit $?");
    });

    test(`${host} sends both design finding types to Fix-First before disposition`, () => {
        const tests = cli ? readFileSync(join(dir, "sections/tests.md"), "utf8") : skill;
        const root = cli ? "${PARAX_ROOT}" : `\${PARAX_ROOT:-$HOME/.parax/runtimes/${host}}`;
        expect(tests).toContain(`later, run \`bun "${root}/bin/parax-design.ts" audit bootstrap-clear\` and re-run.`);
        const review = cli ? readFileSync(join(dir, "sections/pre-merge-review.md"), "utf8") : skill;
        const begin = review.indexOf("## Step 9: Pre-Landing Review");
        const designStep = review.indexOf(cli ? "/sections/design-review-lite.md" : "### Step 10: Design Review Lite", begin);
        const disposition = review.indexOf("AUTO-FIX items", designStep);
        expect(begin).toBeGreaterThan(-1);
        expect(designStep).toBeGreaterThan(begin);
        const resume = review.indexOf("## Step 9 (continued)", designStep);
        expect(resume).toBeGreaterThan(designStep);
        expect(disposition).toBeGreaterThan(resume);
        expect(review.indexOf("10. Persist the review result", disposition)).toBeGreaterThan(disposition);
        const ask = review.slice(resume).split("7. **If ASK items remain,**")[1]!.split("8. After authorized fixes")[0]!;
        expect(ask).toContain("ask about one independent finding at a time");
        expect(ask).toContain("A) Fix  B) Skip");
        expect(ask).toContain("more than six independent findings, ask `D<N>.0` first");
        let section: string;
        if (cli) {
            const design = readFileSync(join(dir, "sections/design-review-lite.md"), "utf8");
            const step10 = design.indexOf("### Step 10:");
            expect(step10).toBeGreaterThan(-1);
            section = design.slice(step10);
        } else {
            section = review.slice(designStep, resume);
        }
        expect(section).toMatch(/AUTO-FIX and ASK/);
        expect(section).toMatch(/ASK.*fix-or-accept/);
        expect(skill).toContain("audit report-read <exact-report>");
    });
}
