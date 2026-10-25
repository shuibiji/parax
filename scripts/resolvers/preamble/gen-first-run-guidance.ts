/**
 * @fileoverview 生成前言里第一次使用和完整流程的一次性提示
 */

/**
 * 生成按启动脚本打印的状态只展示一次的两条提示
 * @returns 首次使用提示一节
 */
export function genFirstRunGuidance(): string {
    return `## First-run guidance (one-time)

Use the user's current language for every user-visible message below. Keep Skill names, commands,
status tokens, and the workflow sequence unchanged. The preamble script already wrote the markers;
\`ACTIVATED\` and \`FIRST_LOOP_SHOWN\` are the values from before that write, so show each tip based
on them and run no marker command yourself.

If \`ACTIVATED\` is \`no\` (first skill run on this machine) AND the preamble printed a non-empty
\`FIRST_TASK:\` value that is NOT \`nongit\`: show ONE short, project-specific heads-up derived from
the token, then CONTINUE with whatever the user actually asked — do NOT halt their task.

Map each token to this meaning:
- \`greenfield\` — say the repository is fresh and suggest shaping it first with \`/parax-plan\`.
- \`code_node\`/\`code_python\`/\`code_rust\`/\`code_go\`/\`code_ruby\`/\`code_ios\` — say the
  repository already contains code and suggest \`/parax-qa\` to see whether it works.
- \`branch_ahead\` — say the branch has work that has not shipped and suggest \`/parax-review\`, then \`/parax-ship\`.
- \`dirty_default\` — say there are uncommitted changes and suggest \`/parax-review\` before committing.
- \`clean_default\` — offer \`/parax-plan\` or \`/parax-qa\` as the next choice.

If \`ACTIVATED\` is \`no\` but \`FIRST_TASK:\` is empty or \`nongit\`: show nothing.

Else if \`ACTIVATED\` is \`yes\` AND \`FIRST_LOOP_SHOWN\` is \`no\`: explain once, in the user's
current language, that ParaX is most useful when one complete loop is finished. Show the exact
sequence **plan → autoplan → implement → review → ship** and the matching Skill names
\`/parax-plan\`, \`/parax-autoplan\`, \`/parax-implement\`,
\`/parax-review\`, and \`/parax-ship\`. Autoplan already includes Plan Case Review. Then continue the current task.

Skip this section if \`ACTIVATED\` and \`FIRST_LOOP_SHOWN\` are both \`yes\`.`;
}
