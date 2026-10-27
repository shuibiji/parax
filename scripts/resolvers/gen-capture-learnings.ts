/**
 * @fileoverview 生成 Skill 结束前记录项目经验的规则
 */

/**
 * 生成经验记录命令和字段规则，记录的 skill 字段填当前 Skill 名
 *
 * 由 autoplan、design-consultation、design-html、design-review、design-shotgun、implement、plan、
 * plan-case-review、plan-design-review、plan-eng-review、plan-review、qa、qa-only、review 和 ship 消费
 * @param skillName 写入经验记录的 Skill 名称
 * @returns 经验记录一节
 */
export function genCaptureLearnings(skillName: string): string {
    return `_Capture learnings_: if you found a durable, non-generic insight this session, log it:

\`\`\`bash
printf '%s' '\{"type":"TYPE","key":"short-key","insight":"one-line description","confidence":8,"source":"observed","skill":"${skillName}","files":["path/to/file"]\}' | bun \${PARAX_ROOT}/bin/parax-learning.ts log
\`\`\`

Exit zero confirms that the command saved the learning. On a non-zero exit, retain the input and
original diagnostic and STOP dependent steps. Use the existing Learning reader to check the same
type, key, and complete content. Report saved or not saved only when the actual result is confirmed;
otherwise report saving as unconfirmed. A limited search with no match does not prove absence.
Keep the original error even when readback confirms saving. Do not automatically repeat the write
or claim that an error rolled it back.

**key:** a short lowercase id — lowercase letters, digits, hyphens, and underscores only. It's the dedup id: same key+type supersedes the older entry, so reuse a key to update a prior learning. **Types:** \`pattern\` (reusable), \`pitfall\` (avoid), \`preference\` (user-stated), \`architecture\` (structural), \`tool\` (library/framework), \`operational\` (env/CLI/workflow), \`investigation\` (root cause finding). **Confidence:** an integer 1-10 (7.5 is rejected) — be honest: an observed pattern you verified in the code is 8-9, an inference you are not sure about is 4-5, an explicit user statement is 10. **Source:** \`observed\` | \`inferred\` | \`user-stated\` | \`cross-model\` — user-stated and cross-model never decay. **skill:** pre-filled with this skill's name (provenance only — search does not match on it) — keep it as is. **files:** the file paths this learning references — /parax-learn's prune checks, for the learnings it reviews (up to 100), that they still exist and flags the learning as stale when they are deleted; omit if none apply. **The bar:** log only real discoveries, not obvious facts or things the user already knows; the test is
whether a future session would save time by knowing it. One real insight beats ten generic notes.`;
}
