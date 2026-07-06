/**
 * @fileoverview 首次运行引导:首跑时根据项目状态给一句管线引导,不阻塞,一次性。
 * 令牌来源=parax-first-task-detect,引导语用 parax 管线语言。
 */
export function genFirstRunGuidance(): string {
    return `## First-run guidance (one-time)

If \`ACTIVATED\` is \`no\` (first skill run on this machine) AND the preamble printed a non-empty \`FIRST_TASK:\` value that is NOT \`nongit\`: show ONE short, project-specific line mapped from the token, as a heads-up, then CONTINUE with whatever the user actually asked — do NOT halt their task. Map the token: \`greenfield\` → "Fresh repo — shape it first with \`/parax:plan\`." \`code_node\`/\`code_python\`/\`code_rust\`/\`code_go\`/\`code_ruby\`/\`code_ios\` → "There's code here — \`/parax:plan\` to start planning, or \`/parax:review\` if something's off." \`branch_ahead\` → "Unshipped work on this branch — \`/parax:review\`." \`dirty_default\` → "Uncommitted changes — \`/parax:review\` before committing." \`clean_default\` → "Pick one: \`/parax:plan\`, \`/parax:review\`, or \`/parax:learn\`." Then run (best-effort):

\`\`\`bash
touch ~/.parax/.activated 2>/dev/null || true
\`\`\`

If \`ACTIVATED\` is \`no\` but \`FIRST_TASK:\` is empty or \`nongit\` (headless, non-git, or nothing actionable): show nothing, just run \`touch ~/.parax/.activated 2>/dev/null || true\`.

Else if \`ACTIVATED\` is \`yes\` AND \`FIRST_LOOP_SHOWN\` is \`no\`: say once as a heads-up (then continue):

> Tip: parax pays off when you complete one loop — **plan → autoplan → plan-case → implement → review**. A common first loop: \`/parax:plan\` to shape it, then \`/parax:autoplan\` to lock it, then \`/parax:implement\`.

Then run \`touch ~/.parax/.first-loop-tip-shown 2>/dev/null || true\`.

Skip this section if \`ACTIVATED\` and \`FIRST_LOOP_SHOWN\` are both \`yes\`.`;
}
