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
    expect(Object.keys(input.engineeringReview)).toEqual(["status", "unresolved", "issuesFound", "criticalGaps", "mode"]);
    const batch = template.slice(template.indexOf("### 4.4 Record real phase results"), template.indexOf("### 4.5"));
    expect(batch).toContain("`clean` or `issues_found` and `visualStatus` of `pass`, `fail`, `unchecked` or `unavailable`");
    expect(batch).toContain("`unresolved <= issuesFound`");
    expect(batch).toContain("`fail` requires `issues_found`");
    expect(batch).toContain("`SCOPE_EXPANSION`, `SELECTIVE_EXPANSION`, `HOLD_SCOPE` or `SCOPE_REDUCTION`; the last two require all three scope counts to be zero");
    expect(batch).toContain("`FULL_REVIEW` or `SCOPE_REDUCED`");
    expect(batch).toContain("otherwise `issues_open`. `issuesFound` includes fixed issues");
    expect(batch).toContain("status (`clean` or `issues_found`), `issues_found`");
    expect(input.designReview).toBeNull();
    expect(template).toContain('`plan-case-review` main record with `via:"autoplan"`');
    expect(template).toContain('render-report "$PLAN_FILE" --review plan-eng-review');
});

test("checks exit conditions before leaving plan mode and saving pending TODOs", () => {
    const gate = template.indexOf("{{EXIT_PLAN_MODE_GATE}}");
    expect(gate).toBeGreaterThan(template.indexOf("## Next Steps"));
    expect(template.indexOf("After the exit checks pass, leave plan mode using this host's completion rules. Then save only the permitted pending TODOs, using their original inputs.")).toBeGreaterThan(gate);
});
