/**
 * @fileoverview 跨评审发现去重与合并——注入到 review(代码路径)。
 * 两件事:1) 同轮多 specialist 发现合并(confidence 分级);2) 跨轮去重(上次跳过的不再打扰)。
 * 真相源 = {branch}-reviews.jsonl 的 findings[] 结构化评审记录;人读 md 不参与去重。
 */
export function genReviewCrossDedup(): string {
  return `### Collect and merge specialist findings

After all specialist subagents complete, collect their outputs.

**Parse findings:**
For each specialist's output:
1. If output is "NO FINDINGS" — skip, this specialist found nothing
2. Otherwise, parse each line as a JSON object. Skip lines that are not valid JSON.
3. Collect all parsed findings into a single list, tagged with their specialist name.

**Confidence field (every finding carries it):**
Each finding MUST have a \`confidence\` field: 1-10 integer. This is a required first-class field:
- 8-10: confirmed (reproducible, evidence-backed, clear exploit path)
- 5-7: likely (strong signal but incomplete evidence)
- 3-4: uncertain (plausible but could be false positive)
- 1-2: noise (guess, vague feeling, no concrete evidence)

**Fingerprint and deduplicate:**
For each finding, compute its fingerprint:
- If \`fingerprint\` field is present, use it
- Otherwise: \`{path}:{line}:{category}\` (if line is present) or \`{path}:{category}\`

Group findings by fingerprint. For findings sharing the same fingerprint:
- Keep the finding with the highest confidence score
- Tag it: "MULTI-SPECIALIST CONFIRMED ({specialist1} + {specialist2})"
- Boost confidence by +1 (cap at 10)
- Note the confirming specialists in the output

**Apply confidence gates:**
- Confidence 7+: show normally in the findings output
- Confidence 5-6: show with caveat "Medium confidence — verify this is actually an issue"
- Confidence 3-4: move to appendix (suppress from main findings)
- Confidence 1-2: suppress entirely

**Compile per-specialist stats:**
After merging findings, compile a \`specialists\` object for the review log.
For each dispatched specialist:
- \`{"dispatched": true, "findings": N, "critical": N, "informational": N}\`
- If skipped by scope: \`{"dispatched": false, "reason": "scope"}\`
- If skipped by gating: \`{"dispatched": false, "reason": "gated"}\`

### Cross-review dedup

Before classifying this round's findings, check whether the user has previously
skipped the same finding — re-surfacing changed code is fair; re-surfacing
unchanged code repeatedly is noise.

1. Read the machine ledger (not the human-readable report):
   \`\`\`bash
   bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts read <slug>
   \`\`\`
   Parse the JSON array output (the records before \`---HEAD---\`).

2. From each record's \`findings\` array (if present), collect entries where:
   - \`action\` strictly equals \`skipped\`
   - \`fingerprint\` is non-empty
   - \`file\` is non-empty

   Ignore \`fixed\` / \`auto-fixed\` entries — those findings can recur and must
   be re-checked.

3. For each skipped finding, determine whether the file has changed since the skip:
   - With a \`commit\` field: \`git log --oneline <commit>..HEAD -- <file>\`
   - Without \`commit\`: fall back to timestamp/textual evidence; treat conservatively.

   File changed → the skip is stale and the finding MUST be raised again.

4. Compute a stable fingerprint for each of this round's findings: \`path:line:category\`
   - \`path\` = repo-relative path
   - \`line\` = best line number; when no line, use the smallest stable anchor
     (function name, symbol, or nearest unique token)
   - \`category\` = correctness | security | performance | maintainability | testing | engineering | scope

5. Suppress only when BOTH conditions hold:
   - This round's fingerprint matches a prior \`skipped\` fingerprint exactly
   - AND the file has not changed since that skip record

   Output: \`Suppressed N findings this round (user previously skipped, code unchanged).\`

6. When writing this round's {branch}-reviews.jsonl record, include \`action\` and
   \`confidence\` for each finding:
   - User skips → \`{ "fingerprint":"path:line:category", "action":"skipped", "file":"path", "confidence":N }\`
   - Manually fixed after review → \`action:"fixed", confidence:N\`
   - Auto-fixed during review → \`action:"auto-fixed", confidence:N\`

Only \`skipped\` drives future suppression. When uncertain whether two findings
are the same, raise rather than suppress.`;
}
