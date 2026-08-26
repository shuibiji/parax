/**
 * @fileoverview 构建前言中的首次使用与完整流程提示
 */

/**
 * 生成前言阶段的一次性首次使用提示
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review parax-upgrade plan-eng-review design-shotgun codegraph plan-design-review
 * design-html implement 和 learn Skills 消费
 * @returns 首次任务提示与完整流程提示规则
 */
export function genFirstRunGuidance(): string {
    return `## First-run guidance (one-time)

If \`ACTIVATED\` is \`no\` (first skill run on this machine) AND the preamble printed a non-empty \`FIRST_TASK:\` value that is NOT \`nongit\`: show ONE short, project-specific line mapped from the token, as a heads-up, then CONTINUE with whatever the user actually asked — do NOT halt their task. Map the token: \`greenfield\` → "Fresh repo — shape it first with \`/parax-plan\`." \`code_node\`/\`code_python\`/\`code_rust\`/\`code_go\`/\`code_ruby\`/\`code_ios\` → "There's code here — \`/parax-plan\` to start planning, or \`/parax-review\` if something's off." \`branch_ahead\` → "Unshipped work on this branch — \`/parax-review\`." \`dirty_default\` → "Uncommitted changes — \`/parax-review\` before committing." \`clean_default\` → "Pick one: \`/parax-plan\`, \`/parax-review\`, or \`/parax-learn\`." Then run (best-effort):

\`\`\`bash
touch ~/.parax/.activated 2>/dev/null || true
\`\`\`

If \`ACTIVATED\` is \`no\` but \`FIRST_TASK:\` is empty or \`nongit\` (headless, non-git, or nothing actionable): show nothing, just run \`touch ~/.parax/.activated 2>/dev/null || true\`.

Else if \`ACTIVATED\` is \`yes\` AND \`FIRST_LOOP_SHOWN\` is \`no\`: say once as a heads-up (then continue):

> Tip: parax pays off when you complete one loop — **plan → autoplan → plan-case → implement → review → ship**. A common first loop: \`/parax-plan\` to shape it, \`/parax-autoplan\` to lock it, \`/parax-plan-case\` to turn it into development scenarios, then \`/parax-implement\`, \`/parax-review\`, and \`/parax-ship\` to deliver.

Then run \`touch ~/.parax/.first-loop-tip-shown 2>/dev/null || true\`.

Skip this section if \`ACTIVATED\` and \`FIRST_LOOP_SHOWN\` are both \`yes\`.`;
}
