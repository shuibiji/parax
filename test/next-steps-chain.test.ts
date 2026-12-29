/**
 * @fileoverview 验证各阶段在实际交接位置按当前结果推荐下一步
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const SKILLS = join(import.meta.dir, "..", "skills");

/**
 * 读取实际生成文档中的交接段落
 * @param file Skill 文档相对路径
 * @param heading 交接标题
 */
function handoff(file: string, heading: string): string {
    const body = readFileSync(join(SKILLS, `${file}.md`), "utf8");
    const marker = `\n${heading}\n`;
    const start = body.indexOf(marker);
    expect(start, `${file}: missing ${heading}`).toBeGreaterThanOrEqual(0);
    return body.slice(start + marker.length).split(/\n#{1,6} /, 1)[0]!.replace(/\s+/g, " ");
}

describe("next-step recommendation chain", () => {
    const plan = handoff("plan/sections/plan-writing", "## Phase 6: Handoff");
    const direction = handoff("plan-review/sections/review-sections", "### Next review choice");
    const design = handoff("plan-design-review/sections/review-sections", "### Handoff");
    const cases = handoff("plan-case-review/sections/review-sections", "### Handoff");
    const engineering = handoff("plan-eng-review/sections/review-sections", "## Next Steps");
    const autoplan = handoff("autoplan/SKILL", "## Next Steps");
    const implement = handoff("implement/SKILL", "## Next Steps");
    const review = handoff("review/SKILL", "## Step 5 — Exit");
    const codex = handoff("codex/SKILL", "## Presenting external output (every mode)");

    test("Plan recommends manual reviews in order without turning them into prerequisites", () => {
        expect(plan).toMatch(/Manual review order.*?Plan Review.*?Plan Design Review.*?Plan Case Review.*?engineering review.*?`skip_eng_review=true`/i);
        expect(plan).toMatch(/not a prerequisite|optional.*standalone/i);
        expect(plan).toMatch(/recommend `\/parax:autoplan`[^.]*without[^.]*launch/i);
        expect(plan).toMatch(/For D,[^.]*without starting another Skill/i);
    });

    test("direction and design reuse Case decisions before offering Engineering", () => {
        expect(direction).toContain("Honor prior choices without asking again");
        expect(direction).toContain("applicable choices in manual order (Design, Case, Engineering), plus finish here");
        expect(design).toContain("offer optional `/parax:plan-case-review` before engineering");
        expect(design).toContain("Reuse any explicit choice");
        expect(design).toContain("Strongly recommend `/parax:plan-eng-review` when `skip_eng_review=false`");
        expect(design).toContain("Retain the choice without invoking another Skill");
    });

    test("Case and Engineering recommend only the applicable next step", () => {
        expect(cases).toContain("With `skip_eng_review=true`, omit Engineering");
        expect(cases).toContain("Honor an existing explicit choice without asking again");
        expect(engineering).toContain("If no blockers or failed items remain and reviews are complete");
        expect(engineering).toContain("recommend `/parax:implement`. No mandatory Case rerun");
        expect(engineering).toContain("If blockers or failed items remain without another applicable handoff, explain and end there");
    });

    test("execution handoffs and Codex advice do not grant release clearance", () => {
        expect(autoplan).toContain("Recommend implementation using the published artifacts. Do not launch another Skill");
        expect(implement).toContain("Hand off to `/parax:review`");
        expect(implement).toContain("no automatic Review, QA, Ship or release clearance");
        expect(review).toContain("Recommend Ship only when appropriate; do not launch it");
        expect(codex).toContain("Review gives GATE then a recommendation and any applicable same-target /parax:review comparison");
    });

    test("handoffs contain no unregistered Skill shortcuts", () => {
        for (const [body, allowed] of [
            [plan, ["autoplan", "plan-eng-review", "plan-review"]],
            [direction, ["design-review", "plan-case-review", "plan-design-review", "plan-eng-review"]],
            [design, ["design-html", "design-shotgun", "plan-case-review", "plan-eng-review", "plan-review"]],
            [cases, ["case-review", "plan-eng-review"]],
            [engineering, ["implement", "plan-case-review", "plan-design-review", "plan-review"]],
            [autoplan, []], [implement, ["review"]], [review, []], [codex, ["review"]],
        ] as const) {
            expect([...new Set([...body.matchAll(/\/parax:([a-z][a-z-]*)/g)].map((match) => match[1]!))].sort()).toEqual([...allowed]);
        }
    });
});

describe("Ship chain endpoint", () => {
    test("delivery of the review and PR/MR URL ends the chain", () => {
        const body = readFileSync(join(SKILLS, "ship/SKILL.md"), "utf8");
        expect(body).toContain("When the user requests Ship, deliver the review and PR/MR URL.");
        expect(body).not.toContain("\n## Next Steps");
    });
});
