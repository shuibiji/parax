/**
 * @fileoverview 经验捕获——注入到所有需存经验的技能模板。
 * 会话结束前提醒 LLM 把可复用洞见写入 learnings.jsonl;skill 来源名构建期烤死,
 * 以便未来按来源追溯。只记真发现,滤掉显而易见的噪音。
 */
export function genCaptureLearnings(skillName: string): string {
    return `_Capture learnings_: if you found a durable, non-generic insight this session, log it:

\`\`\`bash
bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts log <slug> '\{"type":"TYPE","key":"SHORT-KEY","insight":"one-line description","confidence":8,"source":"observed","skill":"${skillName}","files":["path/to/file"]\}'
\`\`\`

**Types:** \`pattern\` (reusable), \`pitfall\` (avoid), \`preference\` (user-stated, no decay), \`architecture\` (structural), \`tool\` (library/framework), \`operational\` (env/CLI/workflow), \`investigation\` (root cause finding). **Confidence:** 1-10 — be honest: an observed pattern you verified in the code is 8-9, an inference you are not sure about is 4-5, an explicit user statement is 10. **Source:** \`observed\` | \`inferred\` | \`user-stated\` | \`cross-model\` — user-stated and cross-model never decay. **skill:** pre-filled with this skill's name (provenance for future recall) — keep it as is. Skip filler — one real insight > ten generic notes.`;
}
