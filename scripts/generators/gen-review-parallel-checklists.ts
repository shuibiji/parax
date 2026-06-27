/**
 * @fileoverview 并行清单审查 resolver——注入到 review 的 2.3(审清单那一步)。
 * 先用脚本确定性选清单(scope+命中率),再按 diff 大小顺序/并行跑选中的清单,合并去重,
 * 对抗补漏,最后把本轮各清单命中写进 review 记录的 checklists 字段(派生闭环,无独立存储)。
 */
export function genReviewParallelChecklists(): string {
  return `Run the review checklists this change warrants — selected by a script, not guessed.

### Select (deterministic)

\`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-checklist-select.ts <slug> --plan <plan-id>\` → a LOAD/SKIP table.
It reads what THIS PLAN's tagged commits touch (diff-scope \`--plan\`, not the whole branch — so on
a branch with several plans only this plan's changes count) + each checklist's hit rate (derived
from this project's journal.jsonl) and decides which checklists apply. Print the table for the user.
- The \`LOAD:\` line = the checklists to run this round; \`SKIP:\` = the rest, with reasons.
- The user may override: \`--<name>\` force-on, \`--no-<name>\` force-off, \`--all-checklists\`.
- Fallbacks (already handled by the script): scope undetermined → all LOAD; no review history
  → nothing gated; a referenced checklist file missing → warned and skipped.
- Optional inspection: \`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-checklist-stats.ts stats <slug>\` shows
  the derived hit-rate view that selection consumes; do not write a separate stats file.

### Run the LOADed checklists

Each lives at \`\${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/<name>.md\` (the shared
standard floor — same files /implement reads at write-time). The diff size
(\`diffLines\` from diff-scope) decides HOW you run the SAME LOAD set:

- **\`baseResolved: false\`** → this plan's diff could not be determined (no tagged commits for
  it), so \`diffLines\` is an unreliable \`0\`. Selection already LOADs everything in this case
  (scope is unknowable), so run those checklists in parallel (treat as a large diff) and warn:
  "plan diff unresolved — verify the plan id and that it has tagged commits."
- **diffLines < 50** (base resolved) → sequential: for each LOADed checklist, Read the whole file
  and walk every applicable item against the diff, citing file:line. No subagents.
- **diffLines >= 50** (base resolved) → parallel: launch ALL LOADed checklists in ONE message (multiple Agent
  tool calls, \`subagent_type: "general-purpose"\`, NOT background). Each subagent prompt:

  "Apply the review checklist below to the diff. Run \`git log --grep \\"[<plan-id>]\\" --fixed-strings -p\`
  (THIS PLAN's commits only, not the whole branch), then check the diff against every item.
  For each finding output one JSON object per line:
  \`{\\"severity\\":\\"CRITICAL|INFORMATIONAL\\",\\"confidence\\":N,\\"path\\":\\"file\\",\\"line\\":N,\\"category\\":\\"...\\",\\"summary\\":\\"...\\",\\"fix\\":\\"...\\",\\"fingerprint\\":\\"path:line:category\\",\\"checklist\\":\\"<name>\\"}\`
  Required: severity, confidence, path, category, summary, checklist. If none, output exactly
  \`NO FINDINGS\`. No preamble, no commentary.
  CHECKLIST: {the checklist file's content}"

  A subagent fails/times out → log it and continue; runs are additive, partial beats none.

### Merge findings

1. Parse each checklist's lines as JSON; skip \`NO FINDINGS\` and non-JSON lines.
2. Fingerprint each: the \`fingerprint\` field, else \`path:line:category\`.
3. Same fingerprint from 2+ checklists → keep the highest confidence, tag
   **MULTI-CHECKLIST CONFIRMED ({names})**, boost confidence +1 (cap 10).
4. Apply the Confidence Calibration gates (7+ show, 5-6 caveat, 3-4 appendix, 1-2 suppress).

All merged findings flow into the Fix-First loop with every other finding.

### Adversarial gap pass (conditional)

Only if \`baseResolved\` is false (diff size unknowable — run it as a precaution) OR diffLines > 200
OR any checklist produced a CRITICAL finding. Run one more subagent
(foreground): give it the adversarial checklist at
\`\${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/adversarial.md\` (if it exists; else run raw),
the merged findings so far, and the diff. Prompt it to find what the checklists MISSED
(cross-cutting concerns, integration boundaries, failure modes), output JSON with
\`"checklist":"adversarial"\`. Merge its findings. NO FINDINGS → note it. Fails → skip silently.

### Record hit rates (for next time — no separate file)

After the merge, compile a \`checklists\` object for this round's \`journal-log.ts\` entry (Step 4):
- each LOADed checklist → \`{ "dispatched": true, "findings": N, "critical": N, "informational": N }\`
- each SKIPped checklist → \`{ "dispatched": false }\`
The next review's Select step derives hit rates from these records — there is no stats file to write.`;
}
