/**
 * @fileoverview 核对 Autoplan 批量评审输入和独立 Case 记账的职责
 */
import {expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const template = readFileSync(join(import.meta.dir, "../skills/autoplan/SKILL.md.tmpl"), "utf8");

test("the review batch example supplies all seven requirement fields without a Case object", () => {
    const input = JSON.parse(template.match(/```json\n([\s\S]*?)\n```/)![1]!);
    expect(Object.keys(input)).toEqual(["planReview", "planReviewVoice", "designReview", "engineeringReview", "engineeringReviewVoice"]);
    expect(Object.keys(input.planReview)).toEqual(["unresolved", "critical_gaps", "issues_found", "mode", "scope_proposed", "scope_accepted", "scope_deferred"]);
    expect(input.designReview).toBeNull();
    expect(template).toContain('`plan-case-review` main record with `via:"autoplan"`');
    expect(template).toContain('render-report "$PLAN_FILE" --review plan-eng-review');
});
