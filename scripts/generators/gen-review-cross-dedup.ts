/**
 * @fileoverview 跨评审去重——注入到 review(代码路径),排在并行清单审查步之后、发现分类之前。
 * 只做一件事:本轮发现若指纹命中用户上次主动 skip 且文件未变,则抑制——不再打扰。
 * 同轮多清单合并/置信度分级/per-checklist stats 由 parallel-checklists 负责,这里不重复。
 * 真相源 = {branch}-reviews.jsonl 的 findings[];人读 md 不参与去重。
 */
export function genReviewCrossDedup(): string {
  return `### Cross-review dedup

Before classifying this round's findings, check whether the user has previously
skipped the same finding — re-surfacing changed code is fair; re-surfacing
unchanged code repeatedly is noise.

1. Read the machine ledger (not the human-readable report):
   \`\`\`bash
   bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts read <slug>
   \`\`\`
   Parse the JSON array output (the records before \`---HEAD---\`).

2. From each record's \`findings\` array (if present; skip \`codex-review\` records —
   their \`findings\` field is a marker count, not an array), collect entries where:
   - \`action\` strictly equals \`skipped\`
   - \`fingerprint\` is non-empty
   - \`file\` is non-empty

   For each collected skipped finding, ALSO note its PARENT record's \`plan\` field
   (from the ledger row that contains the \`findings\` array — e.g. \`record.plan\`).
   The finding's suppression scope is the parent record's plan context, not an
   intrinsic field on the finding itself.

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

5. Suppress only when ALL of these conditions hold:
   - This round's fingerprint matches a prior \`skipped\` fingerprint exactly
   - AND the file has not changed since that skip record
   - AND the prior skip record's \`plan\` context matches this round's plan context:
     a skip from a standalone review (\`plan: "none"\`) does NOT suppress a finding
     in a plan-bound review, and vice versa. Two standalone reviews on the same
     branch DO cross-suppress (same \`"none"\` context).

   Output: \`Suppressed N findings this round (user previously skipped, code unchanged).\`

6. When writing this round's {branch}-reviews.jsonl record, include \`action\` and
   \`confidence\` for each finding:
   - User skips → \`{ "fingerprint":"path:line:category", "action":"skipped", "file":"path", "confidence":N }\`
   - Manually fixed after review → \`action:"fixed", confidence:N\`
   - Auto-fixed during review → \`action:"auto-fixed", confidence:N\`

Only \`skipped\` drives future suppression. When uncertain whether two findings
are the same, raise rather than suppress.`;
}
