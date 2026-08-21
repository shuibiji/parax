/**
 * @fileoverview 第一次用 parax 的人,给一句"从哪儿开始"的提示。就一次,不拦路。
 *
 * 新用户装完插件不知道该跑哪个 skill。开场白的 bash 块会探一眼这个项目现在
 * 什么状态,吐一个标记出来;这段按标记给一句对应的建议:
 * 空仓库 → 建议先 /plan;有代码 → /plan 或 /review;分支上有没推的活 → /review;
 * **主干上**有没提交的改动 → 提交前先 /review;干净的主干 → 三个都行,自己挑。
 * (最后两条只在主干上判;功能分支上再脏也不提这一句。)
 *
 * 说完就接着干用户原本要干的事,**绝不打断**。说完 touch 一个标记文件,
 * 下次就不说了。
 *
 * 探不出状态、或者压根不是 git 仓库、或者无人值守 → 什么都不说,只把标记文件
 * 建上,免得下次又来一遍。
 *
 * 还有第二条提示:已经激活过、但还没提示过完整流程的,说一次"跑完一整圈才划算:
 * plan → autoplan → plan-case → implement → review → ship",同样只说一次。两个提示都
 * 说过了,整段跳过。
 *
 * 消费方(带开场白的 12 个 skill,全都有):
 * - plan
 * - plan-review
 * - plan-eng-review
 * - plan-case
 * - autoplan
 * - implement
 * - review
 * - codex
 * - codegraph
 * - plan-tune
 * - learn
 * - parax-upgrade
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
