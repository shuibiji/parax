/**
 * @fileoverview 验证退出计划模式前的评审报告门禁接线
 */
import {claudeProductRoot} from "./helpers/autoplan-dual-voice.ts";
import {describe, expect, test} from "bun:test";
import {existsSync, readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {rewriteClaudeSkillInvocations} from "../scripts/host-docs.ts";
import {genPlanFileReviewReport} from "../scripts/resolvers/gen-plan-file-review-report.ts";
import {genExitPlanModeGate} from "../scripts/resolvers/gen-exit-plan-mode-gate.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");
// 有主模板的 Skill 名称，用于按构建的做法改写 Claude 调用名
const SKILL_NAMES = readdirSync(join(ROOT, "skills"))
    .filter((name) => existsSync(join(ROOT, "skills", name, "SKILL.md.tmpl")));
// 真实消费退出计划模式门禁的 Skill
const GATE_SKILLS = ["autoplan", "plan-case-review", "plan-review", "plan-design-review", "plan-eng-review", "codex"] as const;
// 消费评审报告写入规则的产物
const REPORT_CONSUMERS: readonly {skill: string; file: string}[] = [
    {skill: "codex", file: "skills/codex/SKILL.md"},
    {skill: "plan-case-review", file: "skills/plan-case-review/sections/review-sections.md"},
    {skill: "plan-review", file: "skills/plan-review/sections/review-sections.md"},
    {skill: "plan-design-review", file: "skills/plan-design-review/sections/review-sections.md"},
    {skill: "plan-eng-review", file: "skills/plan-eng-review/sections/review-sections.md"},
];

describe("review report consumers require terminal unresolved status", () => {
    for (const {skill, file} of REPORT_CONSUMERS) {
        test(`${skill}: ${file} requires the unresolved status as final report content`, () => {
            const path = join(claudeProductRoot(), file);
            expect(existsSync(path), `${file} is missing`).toBe(true);
            const content = readFileSync(path, "utf8");
            expect(content).toContain(rewriteClaudeSkillInvocations(genPlanFileReviewReport(skill), SKILL_NAMES));
            if (skill === "codex") {
                expect(content, "Unresolved sentinel is missing").toContain("NO UNRESOLVED DECISIONS");
                expect(content, "Mandatory unresolved-status contract is missing")
                    .toContain("Unresolved-decisions status (MANDATORY");
                expect(content, "Never-omitted requirement is missing").toMatch(/never omitted/);
                expect(content, "Final non-whitespace requirement is missing")
                    .toMatch(/final\s+non-whitespace/);
            } else {
                expect(content).toContain("the final unresolved-decisions status using the strict Ledger read and the inputs from this review.");
                expect(content).toContain("REVIEW_OUTPUT.reportPath");
                expect(content).toContain('read-published "$PLAN_FILE"');
            }
        });
    }
});

describe("generated Skills enforce the exit gate after the report or section self-check", () => {
    for (const skill of GATE_SKILLS) {
        const before = skill === "codex"
            ? rewriteClaudeSkillInvocations(genPlanFileReviewReport(skill), SKILL_NAMES)
            : skill === "autoplan" ? "Complete the applicable phase Section self-checks." : "## Section self-check";
        for (const host of skill === "codex" ? ["claude"] : ["claude", "codex"]) {
            test(`${host} ${skill} places the complete blocking gate after its self-check or report`, () => {
                const markdown = readFileSync(host === "claude" ? join(claudeProductRoot(), "skills", skill, "SKILL.md") : codexSkillPath(skill), "utf8");
                const gate = genExitPlanModeGate(skill);
                const expected = host === "claude" ? rewriteClaudeSkillInvocations(gate, SKILL_NAMES)
                    : gate.replaceAll("${PARAX_ROOT}", "${PARAX_ROOT:-$HOME/.parax/runtimes/codex}");
                const start = markdown.lastIndexOf(before);
                const at = markdown.indexOf(expected);
                expect(start, `${skill} report or section self-check is missing`).toBeGreaterThanOrEqual(0);
                expect(at, `${skill} exit gate must follow its report or section self-check`).toBeGreaterThanOrEqual(start + before.length);
                const section = markdown.slice(at, at + expected.length);
                expect(section).toContain("Check the report's final non-whitespace line.");
                expect(section).toContain("`+ N unresolved from prior reviews` with N > 0.");
                expect(section).toContain("A bolded sentinel, trailing report prose, or a missing status fails this gate.");
                if (host === "codex") {
                    expect(section).toContain('bun "${PARAX_ROOT:-$HOME/.parax/runtimes/codex}/bin/parax-plan.ts" read-published "$PLAN_FILE"');
                    expect(section).not.toContain("ExitPlanMode");
                }
            });
        }
    }
});
