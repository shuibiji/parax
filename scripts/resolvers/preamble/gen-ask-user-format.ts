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
Hosts may disable native AUQ via \`--disallowedTools AskUserQuestion\` and route
through their MCP variant; calling native there silently fails. Same
questions/options shape; same decision-brief format applies.

If AskUserQuestion is unavailable (no variant in your tool list) OR a call to it
fails, do NOT silently auto-decide or write the decision to the plan file as a
substitute. Follow the **failure fallback** below.

### When AskUserQuestion is unavailable or a call fails

1. **Auto-decide (NOT a failure).** The result contains [plan-tune auto-decide] <id> → <option>
   — a stored preference resolved the question. Proceed with that option.
   Do NOT retry, do NOT fall back to prose.

2. **Genuine failure** — no variant in your tool list, OR the variant is present
   but the call returns an error / missing result (MCP transport error, empty
   result, host bug).
   - If the question may already have been shown (a missing-result error can
     arrive after the user saw it), keep it pending and wait: do not retry and
     do not send a prose question.
   - Once the question is confirmed not shown: if the tool is present and the
     call **errored**, retry the SAME call **once**. Use the answer if one comes
     back; if the question may have been shown this time, keep waiting.
   - Only when the tool is absent, or the retry also failed without showing the
     question, branch on \`SESSION_KIND\` (echoed by the preamble; empty/absent ⇒ \`interactive\`):
     - \`spawned\` -> auto-choose the recommended option. Never prose — a
       spawned session has no human to read prose.
     - \`interactive\` -> **prose fallback** (below).

**Prose fallback — render the decision brief as a markdown message, not a tool
call.** Same information as the tool format below, different structure
(paragraphs, not ✅/❌ bullets). It MUST surface this triad:

1. **A clear ELI10 of the issue itself** — plain, natural language matching the user's current
   language, explaining what's being decided and why it matters (the question, not per-choice),
   and naming the stakes. Lead with it.
2. **Completeness scores per choice** — explicit \`Completeness: X/10\` on EACH
   choice (10 complete, 7 happy-path, 3 shortcut); use the kind-note when
   options differ in kind not coverage, but never silently drop the score.
3. **The recommendation and why** — a \`Recommendation: <choice> because <reason>\`
   line plus the \`(recommended)\` marker on that choice.

Layout: a \`D<N>\` title + a one-line note that AskUserQuestion failed and to
reply with a letter; the issue ELI10; the Recommendation line; then ONE
paragraph per choice carrying its \`(recommended)\` marker, its
\`Completeness: X/10\`, and 2-4 sentences of reasoning — never a bare bullet
list; a closing \`Net:\` line. Split chains / 5+ options: one prose block per
per-option call, in sequence. Then STOP and wait — the user's typed answer
is the decision. In plan mode this satisfies end-of-turn like a tool call.

**Continuation — mapping a typed reply back to a brief.** Each brief carries a
stable label (\`D<N>\`, or \`D<N>.k\` in a split chain). The user references it
(e.g. "3.2: B"). A bare letter maps to the single most-recent UNANSWERED
brief; if more than one is open (a split chain), do NOT guess — ask which
\`D<N>.k\` it answers. Never apply a bare letter ambiguously across a chain.

**One-way / destructive confirmations in prose.** When the decision is a one-way
door (irreversible or destructive — delete, force-push, drop, overwrite),
prose is a WEAKER gate than the tool, so make it stronger: require an
explicit typed confirmation (the exact option letter or word), state
plainly what is irreversible, and NEVER proceed on a vague, partial, or
ambiguous reply — re-ask instead. Treat silence or "ok"/"sure" without the
explicit choice as not-yet-confirmed.

### Format

Every AskUserQuestion is a decision brief and must be sent as tool_use, not prose — unless the
documented failure fallback above applies (interactive session + the call is unavailable or erroring),
in which case the prose fallback is the correct output. Keep the fixed labels and option keys shown below. Write titles, explanations, recommendations, tradeoffs, and impacts in the
user's current language:

\`\`\`
D<N> — <one-line question title>
Project/branch/task: <1 short grounding sentence using _BRANCH>
ELI10: <plain, natural language matching the user's current language; 2-4 sentences naming the stakes>
Stakes if we pick wrong: <one sentence on what breaks, what user sees, what's lost>
Recommendation: <choice> because <one-line reason>
Completeness: A=X/10, B=Y/10   (or: Note: options differ in kind, not coverage — no completeness score)
Pros / cons:
A) <option label> (recommended)
  ✅ <pro — concrete, observable, ≥40 chars>
  ❌ <con — honest, ≥40 chars>
B) <option label>
  ✅ <pro>
  ❌ <con>
Net: <one-line synthesis of what you're actually trading off>
\`\`\`

D-numbering: first question in a skill invocation is \`D1\`; increment yourself. This is a model-level instruction, not a runtime counter.

ELI10 is always present, in the user's current language, not function names. Recommendation is ALWAYS present. Keep the \`(recommended)\` label; AUTO_DECIDE depends on it.

Completeness: use \`Completeness: N/10\` only when options differ in coverage. 10 = complete, 7 = happy path, 3 = shortcut. If options differ in kind, write: \`Note: options differ in kind, not coverage — no completeness score.\`

Accepted shortcuts leave a trail: when the user selects an option that is BOTH Completeness ≤ 7 AND a durable-scope call (architecture or scope cut, never a turn-level choice), record it right away with \`printf '%s' "$DECISION_JSON" | bun "\${PARAX_ROOT}/bin/parax-decision.ts" write\` (or \`... | bun "\${PARAX_ROOT}/bin/parax-decision.ts" supersede "<id>"\` when it replaces an active decision), where \`DECISION_JSON\` is \`{"decision":"...","rationale":"<how far this choice goes, what it leaves out, and when to upgrade to the complete option>","scope":"repo","source":"user"}\`. Then, as part of implementing that option, in the same edit and without another question, mark each cut corner in code with \`parax-shortcut(<decision id>): <how far it goes>, upgrade when <trigger>\` in the language's comment syntax. Record only the user's explicit choice, never on your own initiative. If the write fails, report the actual error, do not claim it was saved, and add no marker without a returned decision id.

Pros / cons: use ✅ and ❌. Minimum 2 pros and 1 con per option when the choice is real; Minimum 40 characters per bullet. Hard-stop escape, only for the stop option of a one-way question (as classified by \`\${PARAX_ROOT}/scripts/question-registry.ts\`) or a destructive-operation confirmation: \`✅ No cons — this is a hard-stop choice\`.

Neutral posture: \`Recommendation: <default> — this is a taste call, no strong preference either way\`; \`(recommended)\` STAYS on the default option for AUTO_DECIDE.

Effort both-scales: when an option involves effort, label both human-team and AI time, e.g. \`(human: ~2 days / AI: ~15 min)\`. Makes AI compression visible at decision time.

Net line closes the tradeoff. Per-skill instructions may add stricter rules.

### Handling 5+ options — split, never drop

AskUserQuestion caps at 4 options. When a decision has 5+ real options, do
NOT drop or merge them. Show every real option first, then pick a compliant shape:

- **Mutually exclusive alternatives** (e.g. version bumps, layout variants):
  ask the first four in one call; ask the later ones only if none of the first
  four fits. Keep a caller-required end/stop choice in every call and count it
  toward the four-option cap.
- **Split per-option** — for independent scope items (e.g. "build E1..E6?").
  Fire N sequential calls, one per option. Default to this when unsure.

Per-option call shape: \`D<N>.k\` header (e.g. D3.1..D3.5), ELI10 per option,
Recommendation, kind-note (no completeness score — Include/Defer/Cut/Hold are
decision actions), and 4 buckets:
**A) Include**, **B) Defer**, **C) Cut**, **D) Hold** (stop chain, discuss).

After the chain, fire \`D<N>.final\` to validate the assembled set (reprompt
dependency conflicts) and confirm the assembled scope. Use \`D<N>.revise-<k>\` to
revise one option without re-running the chain.

For N>6, fire a \`D<N>.0\` meta-AskUserQuestion first (proceed / narrow / batch).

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
UTF-8 native, and manual escaping miscodes long CJK strings). Only \`\\n\`,
\`\\t\`, \`\\"\`, \`\\\\\` remain allowed. Full rationale + worked example: read
\`\${PARAX_ROOT}/docs/askuserquestion-cjk.md\` on demand when a
question contains CJK.

### Self-check before emitting

Before calling AskUserQuestion, verify:
- [ ] D<N> header present
- [ ] ELI10 paragraph present (stakes line too)
- [ ] Recommendation line present with concrete reason
- [ ] Completeness scored (coverage) OR kind-note present (kind)
- [ ] Every option has ≥2 ✅ and ≥1 ❌, each ≥40 chars (or hard-stop escape)
- [ ] (recommended) label on one option (even for neutral-posture)
- [ ] Dual-scale effort labels on effort-bearing options (human / AI)
- [ ] Net line closes the decision
- [ ] You are calling the tool, not writing prose — unless the documented failure
  fallback applies (then: prose with the mandatory triad — issue ELI10,
  per-choice Completeness, Recommendation + \`(recommended)\` — and a "reply
  with a letter" instruction, then STOP)
- [ ] Non-ASCII characters (CJK / accents) written directly, NOT \\u-escaped
- [ ] If you had 5+ options, you showed them all and split or asked four at a time — did NOT drop any
- [ ] If you split, you checked dependencies between options before firing the chain
- [ ] If a per-option Hold fires, you stopped the chain immediately (didn't queue)`;
}
