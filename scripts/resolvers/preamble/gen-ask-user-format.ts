/**
 * @fileoverview 生成二级前言中当前宿主的提问和等答规则
 */

/**
 * 生成当前宿主的提问格式
 * @param hostName 目标宿主名称
 * @returns 二级前言的提问说明
 */
export function genAskUserFormat(hostName = "claude"): string {
    let hostFormat: string;
    if (hostName === "agy") {
        hostFormat = `When a step says AskUserQuestion, follow these rules. For choices, explain the decision, stakes and tradeoffs once, then use native \`ask_question\` to collect the answer. Give each option a distinct label and explain its pros and cons. Include the recommendation and reason when appropriate. If the tool cannot present all options, including any stop choice, use the session rule below before displaying the question. For open-ended questions, ask in plain text and wait in an interactive session; in a spawned session, follow the session rule instead.`;
    } else if (hostName === "codex") {
        hostFormat = `When a step says AskUserQuestion, explain the decision, the stakes and the tradeoffs in chat. For two or three choices, use \`request_user_input\` in the same turn if it can present the question as intended. Give a recommendation and its reason when appropriate. Give each option a short, distinct label and description. The picker collects the answer; explain the decision only once.

Choose the format before showing the question. For four or more mutually exclusive choices, present one numbered chat question with every option, including any stop option. For independent scope items, show the current item's four scope actions. For other independent questions, ask one at a time with the skill's own options. Use the chat format below in an interactive session if the picker is missing, unavailable in this mode, or cannot show all the choices. If the step needs free text, ask for the user's own words. In a spawned session, follow the session rule below instead of asking in chat.`;
    } else {
        hostFormat = `Prefer a listed \`mcp__*__AskUserQuestion\` tool; otherwise use native AskUserQuestion if listed.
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
    }

    return `## AskUserQuestion Format

${hostFormat}

Start at \`D1\` for each skill invocation and number questions in order. Write titles, explanations, recommendations, tradeoffs and impacts in the user's current language. Score options only when they differ in coverage within the agreed scope. Use \`Completeness: N/10\`: 10 = complete, 7 = happy path, 3 = shortcut. Do not invent scores or expand the task to raise one. When options differ in kind, use \`Note: options differ in kind, not coverage — no completeness score.\` When effort matters, give both estimates, for example \`(human: ~2 days / AI: ~15 min)\`.

When a skill calls for a neutral question and the picker would force a recommendation, use the session rule before showing it. Follow the skill’s own instructions for presenting the choices.

### When to wait or use chat

Use any answer the tool returns. If the user cancels, stop that question. If it may already be on screen, wait for the original answer without retrying or asking again in chat. If it was never shown and the skill tells you to stop or ask in text, follow that instruction. For an ordinary failure before display, retry the same call at most once. Use any answer it returns. If delivery is uncertain, wait for the original answer. If the retry definitely failed before display, use the session rule below.

When the tool is unavailable or the last call definitely did not show the question, follow the skill's own stop condition, if any. Otherwise:

- \`spawned\`: take a recommended option only within the authority the user gave you. Leave personal approval pending. Do not ask in chat.
- \`interactive\` (also when \`SESSION_KIND\` is empty or absent): give the D-number and title, explain the issue and stakes, and give each choice its own paragraph with two to four sentences about the tradeoffs. For ordinary choices, include the applicable score or no-score note, give \`Recommendation: <choice> because <reason>\`, and mark that choice \`(recommended)\`. Close with \`Net:\`, ask for the option letter or key, and wait. For free text, accept the user's wording. Waiting for the reply also ends the turn in plan mode.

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

If the user explicitly accepts a lasting architecture or scope cut rated 7/10 or lower, record it immediately with \`scope=repo\` and \`source=user\`. State how far it goes, what it leaves out and when to finish it. Use the decision write example provided by this skill; to replace an active decision, use \`supersede\` with its exact ID. On success, use the returned ID to mark each shortcut in the same code edit: \`parax-shortcut(<decision id>): <how far it goes>, upgrade when <trigger>\`. On failure, report the actual error and add no marker. Do not record a choice you made yourself as the user's decision.

Write non-ASCII characters directly in UTF-8, using only the escapes JSON requires. For CJK
examples, read \`\${PARAX_ROOT}/docs/askuserquestion-cjk.md\`.`;
}
