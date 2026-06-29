/**
 * @fileoverview 跨评审发现去重——注入到 review(代码路径)。
 * 同一分支反复评审时,用户上次主动跳过的发现且文件未再动,本轮不再打扰。
 * 真相源 = {branch}-reviews.jsonl 的 findings[] 结构化评审记录;人读 md 不参与去重。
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

6. When writing this round's {branch}-reviews.jsonl record, include \`action\` for
   each finding:
   - User skips → \`{ "fingerprint":"path:line:category", "action":"skipped", "file":"path" }\`
   - Manually fixed after review → \`action:"fixed"\`
   - Auto-fixed during review → \`action:"auto-fixed"\`

Only \`skipped\` drives future suppression. When uncertain whether two findings
are the same, raise rather than suppress.`;
}
