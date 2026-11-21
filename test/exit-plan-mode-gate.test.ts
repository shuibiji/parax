/**
 * @fileoverview 验证退出计划模式前的评审报告门禁接线
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {rewriteClaudeSkillInvocations} from "../scripts/host-docs.ts";
import {genPlanFileReviewReport} from "../scripts/resolvers/gen-plan-file-review-report.ts";
import {genExitPlanModeGate} from "../scripts/resolvers/gen-exit-plan-mode-gate.ts";

const ROOT = join(import.meta.dir, "..");
// 有主模板的 Skill 名称，用于按构建的做法改写 Claude 调用名
const SKILL_NAMES = readdirSync(join(ROOT, "skills"))
    .filter((name) => existsSync(join(ROOT, "skills", name, "SKILL.md.tmpl")));
// 真实消费退出计划模式门禁的 Skill
const GATE_SKILLS = ["plan-review", "plan-design-review", "plan-eng-review", "codex"] as const;
// 消费评审报告写入规则的产物
const REPORT_CONSUMERS: readonly {skill: string; file: string}[] = [
    {skill: "codex", file: "skills/codex/SKILL.md"},
    {skill: "plan-review", file: "skills/plan-review/sections/review-sections.md"},
    {skill: "plan-design-review", file: "skills/plan-design-review/sections/review-sections.md"},
    {skill: "plan-eng-review", file: "skills/plan-eng-review/sections/review-sections.md"},
];

const GATE_RESOLVER = join(ROOT, "scripts", "resolvers", "gen-exit-plan-mode-gate.ts");
const REPORT_RESOLVER = join(ROOT, "scripts", "resolvers", "gen-plan-file-review-report.ts");

describe("review report consumers require terminal unresolved status", () => {
    for (const {skill, file} of REPORT_CONSUMERS) {
        test(`${skill}: ${file} requires the unresolved status as final report content`, () => {
            const path = join(ROOT, file);
            expect(existsSync(path), `${file} is missing`).toBe(true);
            const content = readFileSync(path, "utf8");
            expect(content, "Unresolved sentinel is missing")
                .toContain("NO UNRESOLVED DECISIONS");
            expect(content).toContain(rewriteClaudeSkillInvocations(genPlanFileReviewReport(skill), SKILL_NAMES));
            if (skill === "codex") {
                expect(content, "Mandatory unresolved-status contract is missing")
                    .toContain("Unresolved-decisions status (MANDATORY");
                expect(content, "Never-omitted requirement is missing").toMatch(/never omitted/);
                expect(content, "Final non-whitespace requirement is missing")
                    .toMatch(/final\s+non-whitespace/);
            } else {
                expect(content).toContain("followed by `+ N unresolved from prior reviews`");
                expect(content).toContain("REVIEW_OUTPUT.reportPath");
                expect(content).toContain('read-published "$PLAN_FILE"');
            }
        });
    }
});

describe("generated Skills enforce terminal unresolved status", () => {
    for (const skill of GATE_SKILLS) {
        test(`${skill}: unresolved status terminates the review report body`, () => {
            const markdown = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
            expect(markdown, "Unresolved sentinel is missing")
                .toContain("NO UNRESOLVED DECISIONS");
            expect(markdown, "Report-body final-line requirement is missing")
                .toContain("review-report BODY'S final non-whitespace line");
            expect(markdown, "Explicit gate failure is missing")
                .toContain("missing status fails this gate");
        });
    }

    test("keeps Autoplan outside the gated Skill set", () => {
        const markdown = readFileSync(join(ROOT, "skills", "autoplan", "SKILL.md"), "utf8");
        const skipIndex = markdown.indexOf("Section skip and working-file rules");
        expect(skipIndex, "Autoplan section skip rules are missing").toBeGreaterThan(0);
        const gateIndex = markdown.indexOf("## EXIT PLAN MODE GATE", skipIndex);
        expect(gateIndex, "Autoplan skip list does not mention the gate")
            .toBeGreaterThan(skipIndex);
        const nextSection = markdown.indexOf("\n---", skipIndex);
        expect(gateIndex, "Gate mention escaped the Autoplan skip list")
            .toBeLessThan(nextSection > 0 ? nextSection : markdown.length);
    });
});

describe("gate generator remains blocking", () => {
    test("keeps all six checks and blocking language", () => {
        const gate = genExitPlanModeGate("codex");
        expect(gate, "Check 1 must reuse the published snapshot").toContain("`REPORT_PLAN_SNAPSHOT`");
        expect(gate, "Check 1 artifact validation is missing")
            .toContain('parax-plan.ts" read-published');
        expect(gate, "Check 2 exact review-report count is missing")
            .toContain("exactly one `## PARAX REVIEW REPORT` section");
        expect(gate.replace(/\s+/g, " "), "Check 3 ordering is missing")
            .toContain("`## PARAX REVIEW REPORT` is the final `## ` section and there is no `## PARAX CASE REPORT` node");
        expect(gate, "Check 4 table and verdict is missing")
            .toMatch(/Runs \/ Status \/ Findings table and a VERDICT line/);
        expect(gate, "Check 5 terminal unresolved status is missing")
            .toContain("review-report BODY'S final non-whitespace line");
        expect(gate, "Check 5 failure condition is missing")
            .toContain("missing status fails this gate");
        expect(gate, "Check 6 ledger write is missing").toContain("`parax-review-log.ts write`");
        expect(gate, "Check 6 ledger read is missing").toContain("`parax-review-log.ts read`");
        expect(gate.indexOf("parax-review-log.ts write"), "Ledger read precedes write")
            .toBeLessThan(gate.indexOf("parax-review-log.ts read"));
        expect(gate, "Gate no longer blocks ExitPlanMode").toContain("do NOT call ExitPlanMode");
        expect(gate.replace(/\s+/g, " "), "No-plan skip is missing")
            .toContain("If no Plan is selected in this invocation's context (for example, a standalone `/parax-codex consult` against a diff), skip every check below.");
        for (const number of [1, 2, 3, 4, 5, 6]) {
            expect(gate, `Check number ${number} is missing`)
                .toMatch(new RegExp(`^${number}\\. `, "m"));
        }
    });

    test("keeps the unresolved-status check mandatory", () => {
        const gate = genExitPlanModeGate("codex");
        const item5Start = gate.indexOf("5. Confirm the review-report BODY'S final");
        const item6Start = gate.indexOf("6. Confirm `parax-review-log.ts write` succeeded");
        expect(item5Start, "Check 5 is missing").toBeGreaterThan(-1);
        expect(item6Start, "Check 6 is missing").toBeGreaterThan(item5Start);
        const item5 = gate.slice(item5Start, item6Start);
        expect(item5, "Check 5 does not reject a missing status")
            .toContain("missing status fails this gate");
        expect(item5.toLowerCase(), "Check 5 gained an if-applicable escape")
            .not.toContain("if applicable");

        const stale = "absorbs CODEX / CROSS-MODEL / UNRESOLVED lines if applicable";
        for (const file of [GATE_RESOLVER, REPORT_RESOLVER]) {
            expect(readFileSync(file, "utf8").includes(stale), `${file} restored stale wording`)
                .toBe(false);
        }
    });

    test("keeps the mandatory unresolved-status block in the report generator", () => {
        const source = readFileSync(REPORT_RESOLVER, "utf8");
        expect(source, "Mandatory contract is missing")
            .toContain("Unresolved-decisions status (MANDATORY");
        expect(source, "Never-omitted requirement is missing").toMatch(/never omitted/);
        expect(source, "Sentinel is missing").toContain("NO UNRESOLVED DECISIONS");
        expect(source, "Bolded-sentinel rejection is missing")
            .toMatch(/bolded one\s+does NOT count/);
    });

    test("places each complete exit gate after the report or section self-check", () => {
        for (const skill of GATE_SKILLS) {
            const gate = rewriteClaudeSkillInvocations(genExitPlanModeGate(skill), SKILL_NAMES);
            const markdown = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
            const before = skill === "codex"
                ? rewriteClaudeSkillInvocations(genPlanFileReviewReport(skill), SKILL_NAMES)
                : "## Section self-check";
            const start = markdown.lastIndexOf(before);
            expect(start, `${skill} report or section self-check is missing`).toBeGreaterThanOrEqual(0);
            expect(markdown.indexOf(gate), `${skill} exit gate must follow its report or section self-check`)
                .toBeGreaterThanOrEqual(start + before.length);
        }
    });
});
