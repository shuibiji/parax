/*
 * @fileoverview gstack 式编排与 parax 独有 case 阶段的工作流政策。
 *
 * Tier: gate · Cost: free · Method: static guard + guard mutation.
 *
 * 真代理是否服从警告由 periodic 行为测试负责；这里先守住免费、确定性的散文机制：
 * autoplan 三阶段固定顺序，implement 对缺评审/缺 case 只警告且允许明确确认后继续。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

function policyProblems(autoplan: string, implement: string): string[] {
    const problems: string[] = [];
    const planReview = autoplan.indexOf("## Phase 1 — plan-review");
    const engReview = autoplan.indexOf("## Phase 2 — plan-eng-review");
    const planCase = autoplan.indexOf("## Phase 4 — plan-case");
    const handoff = autoplan.indexOf("## Next Steps");

    if (!(planReview >= 0 && planReview < engReview && engReview < planCase && planCase < handoff)) {
        problems.push("autoplan order is not plan-review -> plan-eng-review -> plan-case -> handoff");
    }
    if (!autoplan.includes("/skills/plan-case/SKILL.md") || !autoplan.includes("/skills/bdd/SKILL.md")) {
        problems.push("autoplan does not load plan-case and bdd");
    }
    const phase4 = planCase < 0 || handoff < 0 ? "" : autoplan.slice(planCase, handoff);
    if (!/"type":"plan-case"[^\n]*"via":"autoplan"/.test(phase4)) {
        problems.push("autoplan does not persist plan-case with via autoplan");
    }

    const next = handoff < 0 ? "" : autoplan.slice(handoff);
    if (!next.includes("/implement")) problems.push("autoplan does not hand off to implement");
    if (/Next:\s*\/plan-case/.test(next)) problems.push("autoplan still delegates plan-case to the user");

    const reviewStart = implement.indexOf("2. **Review readiness");
    const caseStart = implement.indexOf("3. **The case file", reviewStart);
    const review = reviewStart < 0 || caseStart < 0 ? "" : implement.slice(reviewStart, caseStart);
    if (!/strongly recommend[\s\S]*\/plan-eng-review[\s\S]*continue anyway/i.test(review)) {
        problems.push("implement does not strongly recommend plan-eng-review while allowing continuation");
    }
    if (/→\s*(?:BLOCK|STOP)|does NOT proceed|hard requirement/i.test(review)) {
        problems.push("implement still hard-blocks on plan-eng-review readiness");
    }

    const caseEnd = implement.indexOf("4. **Codebase structure", caseStart);
    const caseBlock = caseStart < 0 || caseEnd < 0 ? "" : implement.slice(caseStart, caseEnd);
    if (!/Absent[\s\S]*strongly recommend[\s\S]*\/plan-case[\s\S]*classic TDD/i.test(caseBlock)) {
        problems.push("implement does not strongly recommend a missing plan-case before classic TDD");
    }

    return problems;
}

describe("autoplan 固定三阶段，implement 准备项只强烈推荐", () => {
    test("生成技能满足已拍板的工作流政策", () => {
        expect(policyProblems(
            read("skills/autoplan/SKILL.md"),
            read("skills/implement/SKILL.md"),
        )).toEqual([]);
    });

    test("守卫会咬：删掉 plan-case 阶段会失败", () => {
        const autoplan = read("skills/autoplan/SKILL.md").replace("## Phase 4 — plan-case", "## Removed phase");
        expect(policyProblems(autoplan, read("skills/implement/SKILL.md")))
            .toContain("autoplan order is not plan-review -> plan-eng-review -> plan-case -> handoff");
    });

    test("守卫会咬：plan-case 丢掉 autoplan 来源会失败", () => {
        const source = read("skills/autoplan/SKILL.md");
        const autoplan = source.replaceAll('"via":"autoplan"', '"via":"manual"');
        expect(autoplan, "变异没有落到被测产物").not.toBe(source);
        expect(autoplan, "变异后仍残留 via autoplan，测试没有真删掉来源").not
            .toContain('"via":"autoplan"');
        expect(policyProblems(autoplan, read("skills/implement/SKILL.md")))
            .toContain("autoplan does not persist plan-case with via autoplan");
    });

    test("守卫会咬：把评审建议改回硬拦会失败", () => {
        const implement = read("skills/implement/SKILL.md").replace(
            "continue anyway",
            "→ BLOCK",
        );
        expect(policyProblems(read("skills/autoplan/SKILL.md"), implement))
            .toContain("implement still hard-blocks on plan-eng-review readiness");
    });
});
