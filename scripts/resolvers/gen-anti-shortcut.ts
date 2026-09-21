/**
 * @fileoverview 构建评审和实现流程的反捷径规则
 */

// Plan Engineering Review、Plan Design Review 和 Review 使用的交互评审规则
const GENERIC_CLAUSE = `**Anti-shortcut clause:** The recorded verdict is the OUTPUT of the interactive review,
not a substitute for it. Finding issues and dumping them straight into that record —
without walking the user through them via AskUserQuestion — is the precise failure mode this
clause exists to block. If you have ANY non-trivial finding, the path from finding to verdict
goes THROUGH AskUserQuestion. Zero findings in every dimension is the only path to a verdict
that bypasses AskUserQuestion. If you catch yourself wanting to record the verdict with
unresolved findings before asking, stop and call AskUserQuestion now — that is the shortcut,
recognize it. The same rule forbids the other shortcuts: deleting or weakening a test to make
the suite green, narrowing a check so it can no longer fire, or marking a box ticked without
doing the work behind it.`;

// Plan Review 使用的评审报告规则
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
as done without running the real test command and seeing the green output.
Each of these is a shortcut — recognize it, and stop.`;

/**
 * 生成评审或实现阶段的反捷径规则
 *
 * 由 plan-eng-review plan-design-review plan-review review 和 implement Skills 在形成结论前消费
 * @param skillName Skill 名称
 * @returns 当前 Skill 的反捷径规则
 */
export function genAntiShortcut(skillName: string): string {
    if (skillName === "plan-review") {
        return PLAN_REVIEW_CLAUSE;
    }
    if (skillName === "implement") {
        return IMPLEMENT_CLAUSE;
    }
    return GENERIC_CLAUSE;
}
