/**
 * @fileoverview 验证 Autoplan 编排与 Implement 就绪策略
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {codexSkillPath} from "./helpers/generated-host-products.ts";

// 仓库读取入口
const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库内文件
 * @param relativePath 仓库内相对路径
 * @returns 文件正文
 */
const read = (relativePath: string): string =>
    readFileSync(join(ROOT, relativePath), "utf8");

/**
 * 检查 Autoplan 与 Implement 的流程合同
 * @param autoplan Autoplan 产物正文
 * @param implement Implement 产物正文
 * @returns 流程问题列表
 */
function policyProblems(autoplan: string, implement: string): string[] {
    const problems: string[] = [];
    const planReview = autoplan.indexOf("## Phase 1 — plan-review");
    const designReview = autoplan.indexOf("## Phase 2 — plan-design-review");
    const engReview = autoplan.indexOf("## Phase 3 — plan-eng-review");
    const finalGate = autoplan.indexOf("## Phase 4 — Final Approval Gate");
    const handoff = autoplan.indexOf("## Next Steps");

    if (!(planReview >= 0 && planReview < designReview && designReview < engReview &&
        engReview < finalGate && finalGate < handoff)) {
        problems.push("autoplan order is not plan-review -> conditional plan-design-review -> plan-eng-review -> final gate -> handoff");
    }
    if (/## Phase 5 — plan-case|\/skills\/plan-case\/SKILL\.md|\/skills\/bdd\/SKILL\.md|"type":"plan-case"/.test(autoplan)) {
        problems.push("autoplan still embeds plan-case");
    }

    const next = handoff < 0 ? "" : autoplan.slice(handoff);
    if (!/Next:\s*\/plan-case/.test(next)) {
        problems.push("autoplan does not hand off to plan-case");
    }
    if (/Next:\s*\/implement/.test(next)) {
        problems.push("autoplan skips the independent plan-case stage");
    }

    const reviewStart = implement.indexOf("2. **Review readiness + findings**");
    const caseStart = implement.indexOf("3. **Embedded CASE", reviewStart);
    const review = reviewStart < 0 || caseStart < 0 ? "" : implement.slice(reviewStart, caseStart);
    const missingReviewStart = review.indexOf("- No qualifying `plan-eng-review` record");
    const missingReviewEnd = review.indexOf("- A clean `plan-review` record", missingReviewStart);
    const missingReviewBlock = missingReviewStart < 0 || missingReviewEnd < 0
        ? ""
        : review.slice(missingReviewStart, missingReviewEnd);
    if (!/engineering planning evidence is absent[\s\S]*warn clearly[\s\S]*AskUserQuestion:[\s\S]*Run `[\s\S]*plan-eng-review[\s\S]*Continue for this run/i.test(missingReviewBlock)) {
        problems.push("implement does not require an explicit decision when plan-eng-review never ran");
    }
    if (!/already chose B[\s\S]*do not ask again[\s\S]*only this\s+implementation run[\s\S]*do not fabricate or append[\s\S]*headless session without that prior authorization is BLOCKED[\s\S]*Explicit B proceeds/i.test(missingReviewBlock)) {
        problems.push("implement does not honor explicit current-run continuation without fabricating review evidence");
    }
    if (/hard gate|STOP before writing\s+production code|cannot substitute/i.test(missingReviewBlock)) {
        problems.push("implement still absolutely blocks an explicitly authorized run without plan-eng-review");
    }
    if (!/status: "issues_found"[\s\S]*risk_accepted:[\s\S]*proceed/i.test(review)) {
        problems.push("implement does not consume durable accepted-risk evidence");
    }
    if (!/status: "issues_found"`? without `risk_accepted`[\s\S]*warn[\s\S]*AskUserQuestion[\s\S]*continue for this run/i.test(review)) {
        problems.push("implement does not offer explicit current-run acceptance after a review found issues");
    }
    if (/plan_body_sha256|parax-plan-fingerprint/.test(review)) {
        problems.push("implement still depends on the retired plan fingerprint mechanism");
    }
    if (!/Standalone[\s\S]*skip Steps 1\.1–1\.3[\s\S]*review-readiness\s+check/i.test(implement)) {
        problems.push("standalone implement is incorrectly coupled to planning review evidence");
    }
    if (!/reviewed body changed after the verdict[\s\S]*Strongly[\s\S]*do not hard-block[\s\S]*ask whether/i.test(review)) {
        problems.push("implement does not surface reviewed-body drift for an explicit decision");
    }
    if (!/Planning review ordering gate[\s\S]*plan-review[\s\S]*later `ts`[\s\S]*STOP before production code[\s\S]*cannot be waived/i.test(review)) {
        problems.push("implement does not invalidate engineering evidence after a later direction review");
    }

    const caseEnd = implement.indexOf("4. **Design artifact handoff", caseStart);
    const caseBlock = caseStart < 0 || caseEnd < 0 ? "" : implement.slice(caseStart, caseEnd);
    if (!/PLAN_SNAPSHOT\.caseReport === null[\s\S]*\/plan-case[\s\S]*classic TDD[\s\S]*Missing CASE is not a hard prerequisite/i.test(caseBlock)) {
        problems.push("implement does not require an explicit missing-CASE decision before classic TDD");
    }

    return problems;
}

describe("autoplan order and implement readiness policy", () => {
    test("generated skills enforce the workflow contract", () => {
        expect(policyProblems(
            read("skills/autoplan/SKILL.md"),
            read("skills/implement/SKILL.md"),
        )).toEqual([]);
    });

    test("templates and Codex products enforce the same policy", () => {
        const autoplanProducts = [
            ["autoplan template", read("skills/autoplan/SKILL.md.tmpl")],
            ["Codex autoplan", readFileSync(codexSkillPath("autoplan"), "utf8")],
        ] as const;
        const implementProducts = [
            ["implement template", read("skills/implement/SKILL.md.tmpl")],
            ["Codex implement", readFileSync(codexSkillPath("implement"), "utf8")],
        ] as const;
        for (const [autoplanName, autoplan] of autoplanProducts) {
            for (const [implementName, implement] of implementProducts) {
                expect(
                    policyProblems(autoplan, implement),
                    `${autoplanName} + ${implementName}`,
                ).toEqual([]);
            }
        }
    });

    test("the guard rejects a missing final gate", () => {
        const source = read("skills/autoplan/SKILL.md");
        const autoplan = source.replace("## Phase 4 — Final Approval Gate", "## Removed final gate");
        expect(autoplan, "mutation did not reach the generated Autoplan skill").not.toBe(source);
        expect(policyProblems(autoplan, read("skills/implement/SKILL.md")))
            .toContain("autoplan order is not plan-review -> conditional plan-design-review -> plan-eng-review -> final gate -> handoff");
    });

    test("the guard rejects plan-case embedded back into Autoplan", () => {
        const source = read("skills/autoplan/SKILL.md");
        const autoplan = source.replace(
            "## Next Steps",
            "## Phase 5 — plan-case\n\n## Next Steps",
        );
        expect(autoplan, "mutation did not reach the generated Autoplan skill").not.toBe(source);
        expect(policyProblems(autoplan, read("skills/implement/SKILL.md")))
            .toContain("autoplan still embeds plan-case");
    });

    test("the guard rejects removing explicit continuation without engineering review", () => {
        const source = read("skills/implement/SKILL.md");
        const implement = source.replace(
            "Explicit B proceeds while carrying",
            "Explicit B still stops while carrying",
        );
        expect(implement, "mutation did not reach the generated implement skill").not.toBe(source);
        expect(policyProblems(read("skills/autoplan/SKILL.md"), implement))
            .toContain("implement does not honor explicit current-run continuation without fabricating review evidence");
    });

    test("the guard rejects stale engineering evidence after a later direction review", () => {
        const source = read("skills/implement/SKILL.md");
        const implement = source.replace(
            "the engineering review predates the latest\n     direction review. STOP before production code",
            "the review order is informational. Continue before production code",
        );
        expect(implement, "mutation did not reach the generated implement skill").not.toBe(source);
        expect(policyProblems(read("skills/autoplan/SKILL.md"), implement))
            .toContain("implement does not invalidate engineering evidence after a later direction review");
    });

    test("the guard rejects silently continuing after engineering issues", () => {
        const source = read("skills/implement/SKILL.md");
        const implement = source.replace(
            "`status: \"issues_found\"` without `risk_accepted`",
            "`status: \"issues_found\"` with no decision needed",
        );
        expect(implement, "mutation did not reach the generated implement skill").not.toBe(source);
        expect(policyProblems(read("skills/autoplan/SKILL.md"), implement))
            .toContain("implement does not offer explicit current-run acceptance after a review found issues");
    });
});
