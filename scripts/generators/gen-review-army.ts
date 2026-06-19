/**
 * @fileoverview 专家评审军 resolver——注入到 review(代码路径,大 diff 才展开)。
 * 把已有的 references/ checklist 当并行专家派出去:各开独立子代理跑一份 checklist,
 * 出 JSON 发现,合并去重,多专家同指一处则升信心。命中率自适应门控:长期零发现的专家自动跳过
 * (security/data-migration 是兜底,永不门控)。每轮回写命中率到 specialist-stats。
 */
export function genReviewArmy(): string {
  return `## Review Army — Parallel Specialist Dispatch

For larger diffs, escalate from the sequential checklist pass to parallel specialist
subagents. Each specialist runs the same \`references/\` checklist you already have, but in a
fresh-context subagent — independent, parallel, and adaptively gated by past hit rate.

### Detect scope and diff size

\`bun \${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts <base>\` → \`{stacks, scopes, diffLines}\`.
- **diffLines < 50** → skip the army; the sequential checklist pass already covered it. Stop here.
- **diffLines >= 50** → continue.

### Read hit rates (adaptive gating)

\`bun \${CLAUDE_PLUGIN_ROOT}/bin/specialist-stats.ts stats\` → one line per specialist with a
\`[GATE_CANDIDATE]\` / \`[NEVER_GATE]\` / \`[ACTIVE]\` tag.

### Select specialists

Map each to its checklist under \`\${CLAUDE_PLUGIN_ROOT}/skills/review/references/\`:
- **Always-on:** testing, maintainability.
- **Conditional on scope:** security (scopes include auth/backend), performance (backend or
  frontend), correctness + engineering (any code change).

**Adaptive gating** (applied after scope selection):
- \`[GATE_CANDIDATE]\` (0 findings in 10+ dispatches) → skip it; print "[name] auto-gated (0 findings in N reviews)."
- \`[NEVER_GATE]\` (security, data-migration) → always dispatch even when silent — they are insurance.
- A \`--<name>\` or \`--all-specialists\` flag in the user prompt force-includes that specialist regardless of gating.

Print the selection: "Dispatching N specialists: [names]. Skipped: [names] (scope). Gated: [names]."

### Dispatch in parallel

Launch ALL selected specialists in a single message (multiple Agent tool calls, \`subagent_type: "general-purpose"\`, NOT background) so they run in parallel. Each subagent prompt:

"You are a specialist code reviewer. Read the checklist below, then run
\`git diff <base>...HEAD\` and apply the checklist to the diff. For each finding, output one
JSON object per line:
\`{\\"severity\\":\\"CRITICAL|INFORMATIONAL\\",\\"confidence\\":N,\\"path\\":\\"file\\",\\"line\\":N,\\"category\\":\\"...\\",\\"summary\\":\\"...\\",\\"fix\\":\\"...\\",\\"fingerprint\\":\\"path:line:category\\",\\"specialist\\":\\"<name>\\"}\`
Required: severity, confidence, path, category, summary, specialist. If no findings, output exactly \`NO FINDINGS\` and nothing else. No preamble, no commentary.

CHECKLIST:
{the checklist file's content}"

If a specialist fails or times out, log it and continue — specialists are additive, partial results beat none.

### Merge findings

1. Parse each specialist's lines as JSON; skip "NO FINDINGS" and non-JSON lines.
2. Fingerprint each: use the \`fingerprint\` field, else \`path:line:category\`.
3. Group by fingerprint. Same fingerprint from 2+ specialists → keep the highest confidence,
   tag **MULTI-SPECIALIST CONFIRMED ({names})**, boost confidence +1 (cap 10).
4. Apply the Confidence Calibration gates (7+ show, 5-6 caveat, 3-4 appendix, 1-2 suppress).

Present merged findings (CRITICAL first, then INFORMATIONAL, confidence descending). They flow
into the same AUTO-FIX vs ASK classification and the Verdict Gate as every other finding.

### Red Team (conditional)

**Activate only if** diffLines > 200 OR any specialist produced a CRITICAL finding. Dispatch one
more foreground subagent:

"You are a red team reviewer. The code was already reviewed by N specialists who found:
{merged findings summary}. Find what they MISSED — cross-cutting concerns, integration-boundary
issues, failure modes the per-checklist specialists don't cover. Run \`git diff <base>...HEAD\`.
Output findings as JSON (same schema, \`specialist:"red-team"\`), or \`NO FINDINGS\`."

Merge any red-team findings before the verdict. Fails/empty → note and continue.

### Record hit rates

After the merge, log one dispatch record per specialist that ran, so future gating learns:
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/specialist-stats.ts log '{"specialist":"<name>","findings":N}'\`
where N is that specialist's finding count this round (0 if it found nothing). Skip specialists
that were gated/skipped (they did not run).`;
}
