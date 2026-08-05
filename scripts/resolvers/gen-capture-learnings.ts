/**
 * @fileoverview 提醒模型:这次会话学到的东西,存进经验库供以后搜。
 *
 * 贴在 skill 快跑完的地方,给出一条写入 learnings.jsonl 的命令,逐字段附了
 * 填写说明。命令里的 skill 字段在构建时就填好当前 skill 名,所以以后能追出
 * 这条经验是哪个环节记下的。
 *
 * key 是去重用的:bin 按 type::key 精确比对,同一个 key+type 只留最新那条
 * (复用同一个 key 就等于覆盖旧的)。所以 key 必须全小写,只用字母、数字、
 * 连字符、下划线——大小写写歪一个字母,同一条洞见就成了两个键,去重失效、
 * 堆成重复。填写说明里给的示范也一律小写。
 *
 * 模板里写 {{CAPTURE_LEARNINGS}},构建时换成这个函数的返回值。
 *
 * 消费方(9 个,只有 skill 名一处各填各的):
 * - plan
 * - plan-review
 * - plan-eng-review
 * - plan-case
 * - autoplan
 * - implement
 * - review
 * - ship
 * - codegraph
 * 和搜索段(PRIOR_LEARNINGS)的名单只差一处:codegraph 只记不搜,learn 只搜不记。
 */
export function genCaptureLearnings(skillName: string): string {
    return `_Capture learnings_: if you found a durable, non-generic insight this session, log it:

\`\`\`bash
printf '%s' '\{"type":"TYPE","key":"short-key","insight":"one-line description","confidence":8,"source":"observed","skill":"${skillName}","files":["path/to/file"]\}' | bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts log
\`\`\`

**key:** a short lowercase id — lowercase letters, digits, hyphens, and underscores only. It's the dedup id: same key+type supersedes the older entry, so reuse a key to update a prior learning. **Types:** \`pattern\` (reusable), \`pitfall\` (avoid), \`preference\` (user-stated), \`architecture\` (structural), \`tool\` (library/framework), \`operational\` (env/CLI/workflow), \`investigation\` (root cause finding). **Confidence:** an integer 1-10 (7.5 is rejected) — be honest: an observed pattern you verified in the code is 8-9, an inference you are not sure about is 4-5, an explicit user statement is 10. **Source:** \`observed\` | \`inferred\` | \`user-stated\` | \`cross-model\` — user-stated and cross-model never decay. **skill:** pre-filled with this skill's name (provenance only — search does not match on it) — keep it as is. **files:** the file paths this learning references — /learn's prune checks, for the learnings it reviews (up to 100), that they still exist and flags the learning as stale when they are deleted; omit if none apply. **The bar:** would this have saved 5+ minutes if a future session
had known it? Below that bar it is filler — one real insight > ten generic notes.`;
}
