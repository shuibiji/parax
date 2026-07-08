/**
 * @fileoverview 反偷懒警告条(注入文本),按 skill 出变体。
 *
 * 拦一种偷懒:评审查到了问题,不用 AskUserQuestion 一条条问用户,
 * 直接把结论全写进评审报告交差。这段文字规定:有任何发现,先弹窗
 * 问完才准写报告;只有全程零发现,才允许不弹窗直接给结论。
 * 下面三段文字说的是同一件事,只是各自贴着自己的场景说:
 * 评审下结论、往评审报告里写发现、写代码提交。
 *
 * 消费方(模板写 {{ANTI_SHORTCUT}},构建时替换成对应的警告条):
 * - plan-arch-review / review — GENERIC_CLAUSE
 * - plan-review               — PLAN_REVIEW_CLAUSE
 * - implement                 — IMPLEMENT_CLAUSE
 */

/**
 * plan-arch-review 和 review 里的警告条。
 * 查到问题,必须先用 AskUserQuestion 问过用户,才能把结论写进评审记录;
 * 一个问题都没查到,才可以不弹窗直接下结论。末尾把同类偷懒一并禁了:
 * 删测试或改弱测试来凑绿、把检查改窄让它报不了警、没干活就打勾。
 */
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

/**
 * plan-review 里的警告条。和上面那条说的是同一件事,只是话说得更具体:
 * plan-review 最后要写一份 ## PARAX REVIEW REPORT,这条警告直接指着
 * 这份报告说——查到问题,先问用户,问完才能写进去。
 * 文字开头带一个 ### 小节标题,因为它在 plan-review 的手册里自成一节。
 */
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

/**
 * implement 里的警告条,禁的是写代码时的偷懒:
 * 不许删测试或改弱测试来凑绿,不许没跑验证就提交,
 * 不许没读过测试就说场景已覆盖,不许没跑真实测试命令就说做完了。
 */
const IMPLEMENT_CLAUSE = `**Anti-shortcut clause for implementation:** Don't delete or weaken a test
to make the suite green. Don't skip verify before committing. Don't claim a
scenario is covered without reading the test that proves it. Don't mark work
as done without running the real test command and seeing the green output.
Each of these is a shortcut — recognize it, and stop.`;

export function genAntiShortcut(skillName: string): string {
    if (skillName === "plan-review") {
        return PLAN_REVIEW_CLAUSE;
    }
    if (skillName === "implement") {
        return IMPLEMENT_CLAUSE;
    }
    return GENERIC_CLAUSE;
}
