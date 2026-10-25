/**
 * @fileoverview 构建评审和实现流程的反捷径规则
 */

// Review 使用的代码评审规则
const REVIEW_CLAUSE = `**Anti-shortcut clause:** The recorded review result is the OUTPUT of handling each finding,
not a substitute for it. A finding that needs a decision (ASK) goes THROUGH AskUserQuestion before
any conclusion. A mechanical fix (AUTO-FIX) is applied directly and then verified. Writing findings
straight into the record instead of handling them is the precise failure mode this clause exists to
block. The same rule forbids the other shortcuts: deleting or weakening a test to make the suite
green, narrowing a check so it can no longer fire, or marking a box ticked without doing the work
behind it.`;

// 四个计划评审共用的评审报告规则
const PLAN_REVIEW_CLAUSE = `### Anti-shortcut clause

**The \`## PARAX REVIEW REPORT\` is the OUTPUT of the interactive review, not a substitute
for it.** Writing every finding into one plan write without firing AskUserQuestion
is the precise failure mode this gate prevents — the model explored, found issues,
and dumped them into a deliverable rather than walking the user through them.
If you have ANY non-trivial finding in any dimension, the path from finding to
verdict goes THROUGH AskUserQuestion. Zero findings in every dimension is the
only path to verdict that bypasses AskUserQuestion. If you find yourself wanting
to write the \`## PARAX REVIEW REPORT\` with findings before asking, stop and call
AskUserQuestion now — recognize the pattern.`;

// Implement 使用的测试和验证规则
const IMPLEMENT_CLAUSE = `**Anti-shortcut clause for implementation:** Don't delete or weaken a test
to make the suite green. Don't skip verify before committing. Don't claim a
scenario is covered without reading the test that proves it. Don't mark work
as done until the applicable real verification is complete: normal TDD work needs
the real test command and its passing output; approved non-TDD work reports the
agreed checks as they actually ran, never as a green test suite. Each of these is
a shortcut — recognize it, and stop.`;

// 使用评审报告规则的计划评审
const PLAN_REVIEW_SKILLS = ["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"];

/**
 * 生成评审或实现阶段的反捷径规则
 *
 * 由 plan-review、plan-design-review、plan-eng-review、plan-case-review、review 和 implement 在形成结论前消费
 * @param skillName Skill 名称
 * @returns 当前 Skill 的反捷径规则
 */
export function genAntiShortcut(skillName: string): string {
    if (PLAN_REVIEW_SKILLS.includes(skillName)) {
        return PLAN_REVIEW_CLAUSE;
    }
    if (skillName === "implement") {
        return IMPLEMENT_CLAUSE;
    }
    return REVIEW_CLAUSE;
}
