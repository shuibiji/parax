/**
 * @fileoverview 经验捕获段(注入文本)。
 *
 * 每个 skill 快跑完时提醒 LLM:如果这次会话里得到了以后还用得上的经验——一条
 * 实在的、不是泛泛套话的发现——就用一条命令把它存进本项目的 learnings.jsonl,
 * 供以后的会话搜索复用。命令带一段 JSON,逐字段给了填写图例;其中 skill 字段
 * 在构建时填入当前 skill 名,记下这条经验来自哪个 skill,便于日后按来源追溯。
 *
 * key 是去重标识:bin 按 `type::key` 精确比对,同一 key+type 只留时间最新的一条
 * (复用同一个 key 即覆盖旧经验)。所以 key 必须小写(字母、数字、连字符、下划线)——大小写写歪一点,
 * 同一条洞见就被当成两个不同的键,去重失效、堆成重复;图例给的示范也统一小写。
 *
 * 消费方(模板写 {{CAPTURE_LEARNINGS}},构建时替换成本函数返回的提醒段):
 * - plan / autoplan / plan-review / plan-eng-review / plan-case / implement /
 *   review / codegraph — 八个 skill 注入同一段,只有 skill 名一处各填各的。跑真分析、
 *   构建、评审、可能得到值得记录的发现的才带;模式修饰、状态操作、维护、只读
 *   经验的 skill 不带;外部二意见类(codex)也不带——它的产出是外部信号
 *   原样呈现,不是自家沉淀的经验。
 *
 * token 名 CAPTURE_LEARNINGS 读作"把这次会话的经验收下来"。
 */
export function genCaptureLearnings(skillName: string): string {
    return `_Capture learnings_: if you found a durable, non-generic insight this session, log it:

\`\`\`bash
bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts log <slug> '\{"type":"TYPE","key":"short-key","insight":"one-line description","confidence":8,"source":"observed","skill":"${skillName}","files":["path/to/file"]\}'
\`\`\`

**key:** a short lowercase id — lowercase letters, digits, hyphens, and underscores only. It's the dedup id: same key+type supersedes the older entry, so reuse a key to update a prior learning. **Types:** \`pattern\` (reusable), \`pitfall\` (avoid), \`preference\` (user-stated), \`architecture\` (structural), \`tool\` (library/framework), \`operational\` (env/CLI/workflow), \`investigation\` (root cause finding). **Confidence:** 1-10 — be honest: an observed pattern you verified in the code is 8-9, an inference you are not sure about is 4-5, an explicit user statement is 10. **Source:** \`observed\` | \`inferred\` | \`user-stated\` | \`cross-model\` — user-stated and cross-model never decay. **skill:** pre-filled with this skill's name (provenance only — search does not match on it) — keep it as is. **files:** the file paths this learning references — /learn's prune checks, for the learnings it reviews (up to 100), that they still exist and flags the learning as stale when they are deleted; omit if none apply. Skip filler — one real insight > ten generic notes.`;
}
