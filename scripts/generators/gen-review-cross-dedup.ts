/**
 * @fileoverview 跨评审发现去重 resolver——注入到 review(代码路径)。
 * 同一分支被反复评审时,用户上次主动跳过的发现、且相关文件没再动过,本次别重复打扰。
 * 真相源 = journal.jsonl 的 findings[] 结构化台账,人读 md 不参与机器去重。
 */
export function genReviewCrossDedup(): string {
  return `## Cross-Review Dedup

Before classifying this round's findings, check whether the user already skipped any of them
in a prior review of this branch — re-surfacing a finding the user deliberately dismissed,
when nothing changed, is noise.

1. Read the machine ledger, not the prose report:
   \`bun \${CLAUDE_PLUGIN_ROOT}/bin/tenet-journal-status.ts <plan-dir>\`

2. From every decision's optional \`findings\` array, collect entries where:
   - \`action\` is exactly \`skipped\`
   - \`fingerprint\` is present
   - \`file\` is present

   Ignore \`fixed\` and \`auto-fixed\` entries. Those findings may regress and MUST be re-checked.

3. For each skipped finding, decide whether its file changed since the skip was logged:
   - use the decision's \`commit\` when present: \`git log --oneline <commit>..HEAD -- <file>\`
   - if \`commit\` is missing, fall back to timestamp/prose evidence and be conservative

   If the file changed, the skip is stale and the finding MUST be re-surfaced.

4. For each of THIS round's findings, compute a stable fingerprint:
   \`path:line:category\`
   - \`path\` = repo-relative file path
   - \`line\` = best available line number; if no line exists, use the smallest stable anchor
   - \`category\` = correctness | security | performance | maintainability | testing | engineering | scope

5. Suppress only when BOTH are true:
   - this round's fingerprint exactly matches a prior \`skipped\` fingerprint
   - that finding's file has not changed since the logged skip commit/timestamp

   Print: \`Suppressed N finding(s) the user previously skipped (code unchanged since).\`

6. When writing this round's \`journal.jsonl\` record, include per-finding actions:
   - user skipped → \`{ "fingerprint":"path:line:category", "action":"skipped", "file":"path" }\`
   - fixed manually after review → \`action:"fixed"\`
   - auto-fixed by the review pass → \`action:"auto-fixed"\`

Only \`skipped\` entries drive future suppression. When unsure whether two findings are the same,
re-surface rather than suppress.`;
}
