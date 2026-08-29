/**
 * @fileoverview 构建各阶段结束时的经验记录说明
 */

/**
 * 生成当前 Skill 结束阶段的经验记录说明
 *
 * 由 design-review plan-case ship qa qa-only design-consultation autoplan plan-review plan review
 * plan-eng-review design-shotgun codegraph plan-design-review design-html 和 implement Skills 消费
 * @param skillName 写入经验记录的 Skill 名称
 * @returns 经验记录命令与字段说明
 */
export function genCaptureLearnings(skillName: string): string {
    return `_Capture learnings_: if you found a durable, non-generic insight this session, log it:

\`\`\`bash
printf '%s' '\{"type":"TYPE","key":"short-key","insight":"one-line description","confidence":8,"source":"observed","skill":"${skillName}","files":["path/to/file"]\}' | bun \${PARAX_ROOT}/bin/parax-learning.ts log
\`\`\`

The command must exit zero before the capture can be reported as complete. A non-zero exit means no record was written: report the exact validation or ledger error and STOP instead of claiming the learning was saved.

**key:** a short lowercase id — lowercase letters, digits, hyphens, and underscores only. It's the dedup id: same key+type supersedes the older entry, so reuse a key to update a prior learning. **Types:** \`pattern\` (reusable), \`pitfall\` (avoid), \`preference\` (user-stated), \`architecture\` (structural), \`tool\` (library/framework), \`operational\` (env/CLI/workflow), \`investigation\` (root cause finding). **Confidence:** an integer 1-10 (7.5 is rejected) — be honest: an observed pattern you verified in the code is 8-9, an inference you are not sure about is 4-5, an explicit user statement is 10. **Source:** \`observed\` | \`inferred\` | \`user-stated\` | \`cross-model\` — user-stated and cross-model never decay. **skill:** pre-filled with this skill's name (provenance only — search does not match on it) — keep it as is. **files:** the file paths this learning references — /learn's prune checks, for the learnings it reviews (up to 100), that they still exist and flags the learning as stale when they are deleted; omit if none apply. **The bar:** would this have saved 5+ minutes if a future session
had known it? Below that bar it is filler — one real insight > ten generic notes.`;
}
