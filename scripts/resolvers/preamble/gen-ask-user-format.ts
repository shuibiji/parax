/**
 * @fileoverview 规定每次问用户问题,都得长成什么样。
 *
 * skill 各问各的,用户看到的就五花八门——有的给推荐有的不给,有的说人话有的
 * 甩函数名,选项多了还可能被偷偷砍掉几个。这段统一定死五件事:
 * 1. 先认工具:"提问"运行时可能是宿主注册的那个,也可能是 Claude Code 自带的。
 *    宿主那个在就优先用——宿主常把自带的关掉,这时候调自带的会静默失败,
 *    问题根本没发出去,模型却以为发了。
 * 2. 工具不好使时怎么办:先分清是偏好系统替用户答了(不算坏,照答案走),
 *    还是真调不通。真调不通才按会话类型分岔——子会话自动选推荐项、
 *    无人值守停下等、有人在就把问题写成一段话让用户打字回。
 * 3. 问题长什么样:说清在问什么(不许甩函数名),必须给推荐项和理由。
 *    (recommended) 这个标签是承重的——自动选项的逻辑就靠认它,删了无人值守
 *    就没法答。
 * 4. 选项超过五个:拆成几轮问,不许偷偷砍,用户的选项集不能动。
 * 5. 发出去前自己对着清单过一遍。
 *
 * 消费方**不是手写清单,是由 preamble-tier 决定的**:这段由 gen-preamble.ts:83
 * 装进 tier 2 的开场白,所以凡 `preamble-tier: 2` 的技能都带它,一个不多一个不少。
 * 当前 12 个:autoplan、codegraph、codex、implement、plan、plan-case、
 * plan-design-review、plan-eng-review、plan-review、plan-tune、review、ship。
 *
 * (此处原先手写"10 个"并漏了 ship —— ship 是 tier 2、确实带这段。
 *  2026-07-28 由 test/resolver-ask-user-format.test.ts 的消费方核对当场抓出。
 *  所以那条测试按 tier 推导,不按这份注释,注释只作说明。)
 *
 * learn、parax-upgrade 是 tier 1,只带基础开场白、不问用户,所以没有这段。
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
   - If it was present and **errored** (not absent), retry the SAME call **once**
     — but only if no answer could have surfaced (a missing-result error can
     arrive after the user already saw the question; retrying would
     double-prompt, so if it may have reached them, treat as pending, don't
     retry).
   - Then branch on \`SESSION_KIND\` (echoed by the preamble; empty/absent ⇒ \`interactive\`):
     - \`spawned\` -> auto-choose the recommended option. Never prose, never
       BLOCKED — a spawned sub-agent has no human to read prose.
       For destructive / irreversible choices, do NOT auto-choose. Instead, report the decision
       to the parent session for explicit confirmation.
     - \`headless\` -> \`BLOCKED — AskUserQuestion unavailable\`; stop and wait
       (no human can answer).
     - \`interactive\` -> **prose fallback** (below).

**Prose fallback — render the decision brief as a markdown message, not a tool
call.** Same information as the tool format below, different structure
(paragraphs, not ✅/❌ bullets). It MUST surface this triad:

1. **A clear ELI10 of the issue itself** — plain English on what's being decided
   and why it matters (the question, not per-choice), naming the stakes. Lead
   with it.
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

Every AskUserQuestion is a decision brief sent as tool_use, not prose:

\`\`\`
D<N> — <one-line question title>
Project/branch/task: <1 short grounding sentence using _BRANCH>
ELI10: <plain English a 16-year-old could follow, 2-4 sentences, name the stakes>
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

ELI10 is always present, in plain English, not function names. Recommendation is ALWAYS present. Keep the \`(recommended)\` label; AUTO_DECIDE depends on it.

Completeness: use \`Completeness: N/10\` only when options differ in coverage. 10 = complete, 7 = happy path, 3 = shortcut. If options differ in kind, write: \`Note: options differ in kind, not coverage — no completeness score.\`

Pros / cons: use ✅ and ❌. Minimum 2 pros and 1 con per option when the choice is real; Minimum 40 characters per bullet. Hard-stop escape for one-way/destructive confirmations: \`✅ No cons — this is a hard-stop choice\`.

Neutral posture: \`Recommendation: <default> — this is a taste call, no strong preference either way\`; \`(recommended)\` STAYS on the default option for AUTO_DECIDE.

Effort both-scales: when an option involves effort, label both human-team and AI time, e.g. \`(human: ~2 days / AI: ~15 min)\`. Makes AI compression visible at decision time.

Net line closes the tradeoff. Per-skill instructions may add stricter rules.

### Handling 5+ options — split, never drop

AskUserQuestion caps at 4 options. When a decision has 5+ real options, do
NOT drop or merge them. Pick a compliant shape:

- **Batch into ≤4-groups** — for coherent alternatives (e.g. version bumps,
  layout variants). One call, 5th surfaced only if first 4 don't fit.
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
(\`parax-question-preference.ts\`) refuses \`never-ask\`
on any \`*-split-*\` id, so split chains are never
AUTO_DECIDE-eligible — the user's option set is sacred.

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
- [ ] If you had 5+ options, you split (or batched into ≤4-groups) — did NOT drop any
- [ ] If you split, you checked dependencies between options before firing the chain
- [ ] If a per-option Hold fires, you stopped the chain immediately (didn't queue)`;
}
