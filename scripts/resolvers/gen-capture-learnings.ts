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
    return `_Capture learnings_: if you found something this session that will save time in a future session, record it. Choose the source and confidence that fit the evidence; the values below are examples. Pass the completed record to the command as one line of JSON:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-learning.ts" log <<'JSON'
{"type":"TYPE","key":"short-key","insight":"one-line description","confidence":8,"source":"observed","skill":"${skillName}","files":["path/to/file"]}
JSON
\`\`\`

Exit zero confirms that the learning was saved. If logging fails, report the actual error,
skip this optional record, and continue independent work with the results already obtained.

**key:** Use a short identifier with letters, digits, hyphens, and underscores only. To update a learning, reuse its type and key. The log keeps both entries; search returns the latest one.
**Types:** \`pattern\` (reusable approach), \`pitfall\` (mistake to avoid), \`preference\` (a preference the user stated), \`architecture\` (structural decision), \`tool\` (library or framework), \`operational\` (environment, CLI, or workflow), \`investigation\` (root cause).
**Confidence:** Use an integer from 1 to 10 (7.5 is rejected). Use 8–9 for a pattern you verified in the code, 4–5 for a tentative inference, and 10 for an explicit user statement.
**Source:** Use \`observed\` for something you verified directly, \`inferred\` for a conclusion you drew, \`user-stated\` for something the user explicitly told you, or \`cross-model\` when models already agree on the finding. Scores for user-stated and cross-model records do not decay.
**skill:** Keep the prefilled Skill name. It identifies where the learning came from; search does not match on it.
**files:** Include the repository paths this learning refers to, or omit this field if there are none. When you run prune, /parax-learn flags references to files that no longer exist.
**The bar:** log only real discoveries, not obvious facts or things the user already knows; the test is
whether a future session would save time by knowing it. One real insight beats ten generic notes.`;
}
