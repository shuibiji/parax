/**
 * @fileoverview 生成二级前言中当前宿主的提问和等答规则
 */

/**
 * 生成当前宿主的提问格式
 * @param hostName 目标宿主名称
 * @returns 二级前言的提问说明
 */
export function genAskUserFormat(hostName = "claude"): string {
    const hostFormat = hostName === "codex" ? `When a step says AskUserQuestion, explain the decision, the stakes and the tradeoffs in chat.
For two or three choices with a suitable picker, give your recommendation and reason when appropriate,
then use \`request_user_input\` in the same turn. Keep the question short and give each choice a distinct
label and a brief description. The picker collects the answer; explain the decision only once.

Choose the format before showing the question. In an interactive session, ask the full question
in chat and wait if the tool is missing, unavailable in the current mode, or cannot show every
choice. In that chat question, show four or more alternatives together, including any stop choice,
or all four actions for the current independent item. If the skill needs free text instead of a
menu choice, ask for the user's own words in an interactive session.`
        : `Prefer a listed \`mcp__*__AskUserQuestion\` tool; otherwise use native AskUserQuestion if listed.
Use this decision brief for ordinary tool questions. Keep the labels and option keys as shown:

\`\`\`
D<N> — <one-line question title>
Project/branch/task: <one sentence using the branch from the preamble's BRANCH line>
ELI10: <2–4 sentences explaining the issue and the stakes in everyday language>
Stakes if we pick wrong: <what breaks, what the user sees, or what is lost>
Recommendation: <choice> because <one-line reason>
Completeness: A=X/10, B=Y/10
Pros / cons:
A) <option label> (recommended)
  ✅ <first concrete benefit>
  ✅ <second concrete benefit>
  ❌ <honest drawback>
B) <option label>
  ✅ <first concrete benefit>
  ✅ <second concrete benefit>
  ❌ <honest drawback>
Net: <one sentence summing up the tradeoff>
\`\`\`

For a real tradeoff, give at least two pros and one con per option. Use at least 40 characters per bullet.
For one-way choices requiring confirmation or destructive actions, only the stop option may use
\`✅ No cons — this is a hard-stop choice\`. For a matter of taste, mark the default \`(recommended)\`
and explain that the choice comes down to preference.

Use one question for up to four alternatives. With five or more, show every real option first.
Offer up to four per batch, including any required stop choice. Tell the user they can see the
rest if none fits; ask about the remaining alternatives only then.`;

    return `## AskUserQuestion Format

${hostFormat}

Start at \`D1\` for each skill invocation and number questions in order. Write titles, explanations,
recommendations, tradeoffs and impacts in the user's current language. For choices that differ in coverage,
use \`Completeness: N/10\` (10 = complete, 7 = happy path, 3 = shortcut). For choices that differ
in kind, use \`Note: options differ in kind, not coverage — no completeness score.\` instead.
When effort matters, give both time estimates, e.g. \`(human: ~2 days / AI: ~15 min)\`.

If a skill requires a neutral question and the picker would force a recommendation, use the session
rule below before opening it. For an upgrade notice, present **Upgrade now**, **Not now** and
**Never ask again** as equal choices. Omit scores, recommendations and defaults. Without an
explicit answer, do not install anything or save a preference.

### When to wait or use chat

Use any answer the tool returns. If a call may have shown the question, wait for its answer;
do not retry or ask again in chat. If it definitely failed without showing the question and the
skill calls for a text question, follow the session rule now. Otherwise retry the same call once
if not already retried. Use its answer; if the retry may have shown the question, wait.

When no suitable tool is available or the retry failed without showing the question:
- \`spawned\`: take the recommended option within the authority the user gave you. If the step
  requires the user's own approval, leave it pending, even if approval is recommended. Do not
  send a text question.
- \`interactive\` (also when \`SESSION_KIND\` is empty or absent): ask the current question in chat.
  Use its D-number and title, explain the issue and stakes, then give one paragraph per choice
  with 2–4 sentences on its tradeoffs. Include the applicable coverage score per choice or the
  no-score note. For ordinary choices, give a \`Recommendation: <choice> because <reason>\` line
  and mark the recommended choice \`(recommended)\`. Close with \`Net:\`, ask for the option letter or key, and wait. For free
  text, accept the user's wording. Waiting here also ends the turn in plan mode.

Match a typed reply to its D-number, including any suffix. A bare letter answers the one pending
question; if several are open, ask which one it answers. For irreversible or destructive actions,
explain what cannot be undone and ask for the exact option letter or word. A vague reply leaves
that action unconfirmed; clarify before proceeding.

### Independent scope items

When choices can be decided separately, ask one item at a time (the default when unsure).
For more than six items ask \`D<N>.0\` first: proceed, narrow the scope, or batch. Explain any
dependency in the item's \`D<N>.k\` brief, recommend an action with a reason, and use the no-score
note. Offer **A) Include**, **B) Defer**, **C) Cut**, **D) Hold**. On Hold, stop and discuss;
resume only when the user asks to continue or names the next item. Resolve conflicts separately,
then use \`D<N>.final\` to confirm the set and any consequences the user explicitly accepted.
To revise one item, ask \`D<N>.revise-<k>\` and confirm the updated set without rerunning the chain.
For worked examples with more than four options, read \`\${PARAX_ROOT}/docs/askuserquestion-split.md\`.

### Accepted shortcuts

If the user explicitly accepts a lasting architecture or scope cut rated 7/10 or lower, record it
immediately with \`scope=repo\` and \`source=user\`. State how far it goes, what it leaves out and
when to finish it. Use the write example in Context Recovery, or supersede the old ID if replacing
an active decision. On success, use the returned ID to mark each shortcut in the same code edit:
\`parax-shortcut(<decision id>): <how far it goes>, upgrade when <trigger>\`. On failure, report the
actual error and add no marker. Do not record a choice you made yourself as the user's decision.

Write non-ASCII characters directly in UTF-8, using only the escapes JSON requires. For CJK
examples, read \`\${PARAX_ROOT}/docs/askuserquestion-cjk.md\`.`;
}
