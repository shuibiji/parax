/**
 * @fileoverview 构建前言中的首次使用与完整流程提示
 */

/**
 * 生成前言阶段的一次性首次使用提示
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review upgrade plan-eng-review design-shotgun codegraph plan-design-review
 * design-html implement 和 learn Skills 消费
 * @returns 首次任务提示与完整流程提示规则
 */
export function genFirstRunGuidance(): string {
    return `## First-run guidance (one-time)

Use the user's current language for every user-visible message below. Keep Skill names, commands,
status tokens, and the workflow sequence unchanged.

If \`ACTIVATED\` is \`no\` (first skill run on this machine) AND the preamble printed a non-empty
\`FIRST_TASK:\` value that is NOT \`nongit\`: show ONE short, project-specific heads-up derived from
the token, then CONTINUE with whatever the user actually asked — do NOT halt their task.

Map each token to this meaning:
- \`greenfield\` — say the repository is fresh and suggest \`/parax-plan\`.
- \`code_node\`/\`code_python\`/\`code_rust\`/\`code_go\`/\`code_ruby\`/\`code_ios\` — say the
  repository already contains code and suggest \`/parax-plan\` for planning or \`/parax-review\`
  when something appears wrong.
- \`branch_ahead\` — say the branch has work that has not shipped and suggest \`/parax-review\`.
- \`dirty_default\` — say there are uncommitted changes and suggest \`/parax-review\` before committing.
- \`clean_default\` — offer \`/parax-plan\`, \`/parax-review\`, or \`/parax-learn\` as the next choice.

Then run (best-effort):

\`\`\`bash
touch "\${PARAX_STATE_ROOT:-$HOME/.parax}/.activated" 2>/dev/null || true
\`\`\`

If \`ACTIVATED\` is \`no\` but \`FIRST_TASK:\` is empty or \`nongit\` (headless, non-git, or nothing actionable): show nothing, just run \`touch "\${PARAX_STATE_ROOT:-$HOME/.parax}/.activated" 2>/dev/null || true\`.

Else if \`ACTIVATED\` is \`yes\` AND \`FIRST_LOOP_SHOWN\` is \`no\`: explain once, in the user's
current language, that ParaX is most useful when one complete loop is finished. Show the exact
sequence **plan → autoplan → implement → review → ship** and the matching Skill names
\`/parax-plan\`, \`/parax-autoplan\`, \`/parax-implement\`,
\`/parax-review\`, and \`/parax-ship\`. Autoplan already includes Plan Case Review. Then continue the current task.

Then run \`touch "\${PARAX_STATE_ROOT:-$HOME/.parax}/.first-loop-tip-shown" 2>/dev/null || true\`.

Skip this section if \`ACTIVATED\` and \`FIRST_LOOP_SHOWN\` are both \`yes\`.`;
}
