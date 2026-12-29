/**
 * @fileoverview 构建评审和实现流程的反捷径规则
 */

import {PLAN_REVIEW_PHASES} from "../../lib/services/plan";

/**
 * 生成代码评审的反捷径规则
 * @param ask 当前宿主的提问工具
 */
const reviewClause = (ask: string) => `**Anti-shortcut clause:** The recorded review result is the OUTPUT of handling each finding,
not a substitute for it. For an ASK finding, use the shared question flow when Fix-First calls for a new
decision in this review. Use ${ask} or the shared flow's existing unavailable-tool and failure exits.
Apply and verify a mechanical fix (AUTO-FIX) only within the scope authorized for this review.
If the review is read-only or the file is outside that scope, leave it unchanged and report the finding as unfixed. Writing findings
straight into the record instead of handling them is the precise failure mode this clause exists to
block. The same rule forbids the other shortcuts: deleting or weakening a test to make the suite
green, narrowing a check so it can no longer fire, or marking a box ticked without doing the work
behind it.`;

/**
 * 生成四个计划评审共用的报告规则
 * @param ask 当前宿主的提问工具
 */
const planReviewClause = (ask: string) => `### Anti-shortcut clause

**The \`## PARAX REVIEW REPORT\` is the OUTPUT of the interactive review, not a substitute
for it.** Do not dump findings into a plan write instead of handling them.
If a non-trivial finding still needs a decision, follow the shared question flow
before the verdict: use ${ask} or its existing unavailable-tool and failure exits;
a pending answer is not approval. Reuse an existing applicable decision instead of asking again.
If there are no findings, skip finding-related questions.`;

// Implement 使用的测试和验证规则
const IMPLEMENT_CLAUSE = `**Anti-shortcut clause for implementation:** Don't delete or weaken a test
to make the suite green. Run the agreed checks before committing. Don't claim a
scenario is covered without reading the test that proves it. Don't mark work
as done until the applicable real verification is complete. For TDD work, report the actual command and whether the target and affected tests passed.
Mark the work as verified only if all those tests passed.
Report other failures and their actual disposition. A deferred failure still counts as a failed test.
For approved non-TDD work, report how the agreed checks actually ran, without claiming a green test suite.`;

/**
 * 生成评审或实现阶段的反捷径规则
 *
 * 四个规划评审共用报告规则，Review 和 Implement 各用自己的检查规则
 * @param skillName Skill 名称
 * @param hostName 目标宿主名称
 * @returns 当前 Skill 的反捷径规则
 */
export function genAntiShortcut(skillName: string, hostName = "claude"): string {
    let ask = "AskUserQuestion";
    if (hostName === "codex") {
        ask = "request_user_input";
    } else if (hostName === "agy") {
        ask = "ask_question";
    }
    if (PLAN_REVIEW_PHASES.some((phase) => phase === skillName)) {
        return planReviewClause(ask);
    }
    if (skillName === "implement") {
        return IMPLEMENT_CLAUSE;
    }
    return reviewClause(ask);
}
