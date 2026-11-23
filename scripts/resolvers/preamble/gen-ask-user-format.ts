/**
 * @fileoverview 生成二级前言里统一的提问格式和提问失败处理
 */

/**
 * 生成提问格式一节
 * @returns 选工具、失败处理、决策说明格式、多选项拆分和发出前自查
 */
export function genAskUserFormat(): string {
    return `## AskUserQuestion Format

### Tool resolution (read first)

"AskUserQuestion" can resolve to two tools at runtime: the **host MCP variant**
(e.g. \`mcp__<host>__AskUserQuestion\` — appears in your tool list when the host
registers it) or the **native** Claude Code tool.

**Rule:** if any \`mcp__*__AskUserQuestion\` variant is in your tool list, prefer it.
Otherwise, use the native AskUserQuestion tool if it is listed. Both tools take
the same questions and options and use the same decision-brief format.

If neither tool is listed or the call fails, do NOT silently auto-decide or write the decision to the plan file as a
substitute. Follow the **failure fallback** below.

### When AskUserQuestion is unavailable or a call fails

1. **Auto-decide (NOT a failure).** The result contains [plan-tune auto-decide] <id> → <option>
   — a stored preference resolved the question. Proceed with that option.
   Do NOT retry, do NOT fall back to prose.

2. **Genuine failure** — neither tool is listed, or the call returns an error or no result.
   - If the question may already have been shown (a missing-result error can
     arrive after the user saw it), keep it pending and wait: do not retry and
     do not send a prose question.
   - If the tool is present, the call returned an error or no result, and you know the
     question was not shown, retry the SAME call **once**. Use any answer the retry
     returns, including a saved preference. If it returns no answer but may have
     shown the question, keep waiting.
   - Only when the tool is absent, or the retry also failed without showing the
     question, branch on \`SESSION_KIND\` (echoed by the preamble; empty/absent ⇒ \`interactive\`):
     - \`spawned\` -> auto-choose the recommended option and continue within the
       existing authorization. If the caller requires the user's own approval,
       that requirement still applies. Do not send a prose question.
     - \`interactive\` -> **prose fallback** (below).

**Prose fallback — render the decision brief as a markdown message, not a tool
call.** Same information as the tool format below, different structure
(paragraphs, not ✅/❌ bullets). It MUST surface this triad:

1. **A clear ELI10 of the issue itself** — plain, natural language matching the user's current
   language, explaining what's being decided and why it matters (the question, not per-choice),
   and naming the stakes. Lead with it.
2. **Completeness.** If the options differ in coverage, give each choice a
   \`Completeness: X/10\` score in its own paragraph. If they differ in kind, use the fixed no-score
   note from Format instead.
3. **The recommendation and why** — a \`Recommendation: <choice> because <reason>\`
   line plus the \`(recommended)\` marker on that choice.

Start with the current question's D-number and title. Say that the tool was
unavailable or returned no answer, and ask the user to reply with a letter. If more
mutually exclusive alternatives remain, tell the user they can ask to see the next batch
if none of the current choices fits. Give the issue ELI10, the Recommendation line,
then ONE paragraph per choice with 2-4 sentences of
reasoning — never a bare bullet list. Mark only the recommended choice.
Close with a \`Net:\` line. Ask the current question only: one batch of
alternatives or one item from a split chain. Then STOP and wait for the reply.
In plan mode this satisfies end-of-turn like a tool call.

**Continuation — mapping a typed reply back to a brief.** Each brief carries a
stable label: use the current question's D-number, including its suffix in a
split chain. The user can reference it
(e.g. "3.2: B"). A bare letter maps to the single most-recent UNANSWERED
brief; if more than one is open (a split chain), do NOT guess — ask which
brief it answers. Never apply a bare letter ambiguously across a chain.

**One-way / destructive confirmations in prose.** For a one-way question,
follow the caller's requirement for the user's own answer. If the choice is
irreversible or destructive, explain what cannot be undone and ask the user to
type the exact option letter or word. Wait if there is no reply. If the reply
is vague, keep the choice unconfirmed and ask which option the user meant.

### Format

Every AskUserQuestion is a decision brief and must be sent as tool_use, not prose — unless the
documented failure fallback above applies for an interactive session,
in which case the prose fallback is the correct output. Keep the fixed labels and option keys shown below. Write titles, explanations, recommendations, tradeoffs, and impacts in the
user's current language:

\`\`\`
D<N> — <one-line question title>
Project/branch/task: <one short sentence using the branch from the preamble's BRANCH line>
ELI10: <plain, natural language matching the user's current language; 2-4 sentences naming the stakes>
Stakes if we pick wrong: <one sentence on what breaks, what user sees, what's lost>
Recommendation: <choice> because <one-line reason>
Completeness: A=X/10, B=Y/10
Pros / cons:
A) <option label> (recommended)
  ✅ <first concrete benefit, ≥40 chars>
  ✅ <second concrete benefit, ≥40 chars>
  ❌ <honest drawback, ≥40 chars>
B) <option label>
  ✅ <first benefit>
  ✅ <second benefit>
  ❌ <drawback>
Net: <one-line synthesis of what you're actually trading off>
\`\`\`

D-numbering: first question in a skill invocation is \`D1\`; increment yourself. This is a model-level instruction, not a runtime counter.

ELI10 is always present, in the user's current language, not function names. Recommendation is ALWAYS present. Keep the \`(recommended)\` label; AUTO_DECIDE depends on it.

Completeness: use \`Completeness: N/10\` only when options differ in coverage. 10 = complete, 7 = happy path, 3 = shortcut. If options differ in kind, replace the entire \`Completeness:\` line with \`Note: options differ in kind, not coverage — no completeness score.\`

Accepted shortcuts leave a trail: when the user selects an option that is BOTH Completeness ≤ 7 AND a durable-scope call (architecture or scope cut, never a turn-level choice), record it right away with \`printf '%s' "$DECISION_JSON" | bun "\${PARAX_ROOT}/bin/parax-decision.ts" write\` (or \`printf '%s' "$DECISION_JSON" | bun "\${PARAX_ROOT}/bin/parax-decision.ts" supersede "<id>"\` when it replaces an active decision), where \`DECISION_JSON\` is \`{"decision":"...","rationale":"<how far this choice goes, what it leaves out, and when to upgrade to the complete option>","scope":"repo","source":"user"}\`. Then, as part of implementing that option, in the same edit and without another question, mark each cut corner in code with \`parax-shortcut(<decision id>): <how far it goes>, upgrade when <trigger>\` in the language's comment syntax. Record only the user's explicit choice, never on your own initiative. If the write fails, report the actual error, do not claim it was saved, and add no marker without a returned decision id.

Pros / cons: use ✅ and ❌. Minimum 2 pros and 1 con per option when the choice is real; Minimum 40 characters per bullet. For a question classified as one-way by \`\${PARAX_ROOT}/scripts/question-registry.ts\`, or a confirmation of a destructive action, only the stop option may use \`✅ No cons — this is a hard-stop choice\`.

Neutral posture: \`Recommendation: <default> — <explain in the user's language that this is a taste call with no strong preference>\`; \`(recommended)\` STAYS on the default option for AUTO_DECIDE.

Effort both-scales: when an option involves effort, label both human-team and AI time, e.g. \`(human: ~2 days / AI: ~15 min)\`. Makes AI compression visible at decision time.

Net line closes the tradeoff. Per-skill instructions may add stricter rules.

### Handling 5+ options — split, never drop

AskUserQuestion caps at 4 options. When a decision has 5+ real options, do
NOT drop or merge them. Show every real option first, then pick a compliant shape:

- **Mutually exclusive alternatives** (e.g. version bumps, layout variants):
  Offer up to four options per call, including any end/stop choice the caller
  requires. Ask about the remaining alternatives only if none of the current ones fits.
- **Split per-option** — for independent scope items (e.g. "build E1..E6?").
  Fire N sequential calls, one per option. Default to this when unsure.
  If an item depends on another, explain that dependency in the item's ELI10.

Per-option call shape: \`D<N>.k\` header (e.g. D3.1..D3.5), ELI10 per option,
Recommendation, kind-note (no completeness score — Include/Defer/Cut/Hold are
decision actions), and 4 buckets:
**A) Include**, **B) Defer**, **C) Cut**, **D) Hold** (stop chain, discuss).
After a Hold, resume only when the user asks to continue or names the next item.

If the selections conflict, ask about the conflict on its own before confirming
the set. In \`D<N>.final\`, summarize the choices and any consequences the user
explicitly accepted, and ask the user to confirm the set. To change one choice, use \`D<N>.revise-<k>\`, then confirm
the updated set without rerunning the chain.

For a split chain with more than six items, ask \`D<N>.0\` first (proceed / narrow / batch).

question_ids for split chains: \`<skill>-split-<option-slug>\` (kebab-case ASCII,
≤64 chars, \`-2\`/\`-3\` suffix on collision). The preference checker
(\`parax-question-preference.ts\`) always returns a normal ask for any
\`*-split-*\` id: neither \`never-ask\` nor \`ask-only-for-one-way\` can skip a
split question — the user's option set is sacred.

**Full rule + worked examples + Hold/dependency semantics:** read
\`\${PARAX_ROOT}/docs/askuserquestion-split.md\` on demand when N>4.

**Non-ASCII characters — write directly, never \\u-escape.** When any string
field contains Traditional or Simplified Chinese, Japanese, Korean, or other non-ASCII text,
emit the literal UTF-8 characters; never escape them as \`\\uXXXX\` (the pipe is
UTF-8 native, and manual escaping can corrupt long CJK strings). Use the escapes
that JSON string syntax requires. Full rationale + worked example: read
\`\${PARAX_ROOT}/docs/askuserquestion-cjk.md\` on demand when a
question contains CJK.

### Self-check before emitting

Before sending a question, check the items that apply to its format:
- [ ] D<N> header present
- [ ] The ELI10 explains the stakes. Tool questions also include the separate stakes line.
- [ ] Recommendation line present with concrete reason
- [ ] Completeness scored (coverage) OR kind-note present (kind)
- [ ] Tool questions: every option has ≥2 ✅ and ≥1 ❌, each ≥40 chars (or hard-stop escape). For prose, give each choice one paragraph with 2-4 sentences of reasoning.
- [ ] (recommended) label on one option (even for neutral-posture)
- [ ] Dual-scale effort labels on effort-bearing options (human / AI)
- [ ] Net line closes the decision
- [ ] For a question you are about to send, use the tool unless the interactive prose fallback
  above applies. In that case, explain the issue, score coverage or give the no-score note,
  mark the recommended choice and say why, ask for a letter, then wait.
- [ ] Non-ASCII characters (CJK / accents) written directly, NOT \\u-escaped
- [ ] If you had 5+ options, you showed them all and split or asked four at a time — did NOT drop any
- [ ] If you split, you checked dependencies between options before firing the chain
- [ ] If a per-option Hold fires, you stopped the chain immediately (didn't queue)`;
}
