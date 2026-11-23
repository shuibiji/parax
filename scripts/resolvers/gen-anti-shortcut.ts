/**
 * @fileoverview 构建评审和实现流程的反捷径规则
 */

// Review 使用的代码评审规则
const REVIEW_CLAUSE = `**Anti-shortcut clause:** The recorded review result is the OUTPUT of handling each finding,
not a substitute for it. For an ASK finding, use the shared question flow when Fix-First calls for a new
decision in this review. Use AskUserQuestion or the shared flow's existing unavailable-tool and failure exits.
Apply and verify a mechanical fix (AUTO-FIX) only within the scope authorized for this review.
If the review is read-only or the file is outside that scope, leave it unchanged and report the finding as unfixed. Writing findings
straight into the record instead of handling them is the precise failure mode this clause exists to
block. The same rule forbids the other shortcuts: deleting or weakening a test to make the suite
green, narrowing a check so it can no longer fire, or marking a box ticked without doing the work
behind it.`;

// 四个计划评审共用的评审报告规则
const PLAN_REVIEW_CLAUSE = `### Anti-shortcut clause

**The \`## PARAX REVIEW REPORT\` is the OUTPUT of the interactive review, not a substitute
for it.** Do not dump findings into a plan write instead of handling them.
If a non-trivial finding still needs a decision, follow the shared question flow
before the verdict: use AskUserQuestion or its existing unavailable-tool and failure exits.
Reuse an existing applicable decision instead of asking again. Zero findings require no question.
If you find yourself wanting to write the \`## PARAX REVIEW REPORT\` while a non-trivial finding
still needs a decision, stop and follow that flow; a pending answer is not approval.`;

// Implement 使用的测试和验证规则
const IMPLEMENT_CLAUSE = `**Anti-shortcut clause for implementation:** Don't delete or weaken a test
to make the suite green. Run the agreed checks before committing. Don't claim a
scenario is covered without reading the test that proves it. Don't mark work
as done until the applicable real verification is complete. For TDD work, report the actual command and whether the target and affected tests passed.
Mark the work as verified only if all those tests passed.
Report other failures and their actual disposition. A deferred failure still counts as a failed test.
For approved non-TDD work, report how the agreed checks actually ran, without claiming a green test suite.`;

// 使用评审报告规则的计划评审
const PLAN_REVIEW_SKILLS = ["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"];

/**
 * 生成评审或实现阶段的反捷径规则
 *
 * 规则用于三个规划评审、Review 和 Implement；传入 plan-case-review 也返回规划评审版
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
