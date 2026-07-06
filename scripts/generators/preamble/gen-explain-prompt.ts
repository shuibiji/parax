/**
 * @fileoverview preamble 段:回答详略偏好一次性引导(TIER1 全员)。
 * 首次交互会话问一次"保持详细还是省话",两个答案都显式写入 explain_level
 * (选默认也写,不留"未设"悬空态);用户已自行设过该键 = 已答,不问。
 * 信号由 preamble bash 生产(EXPLAIN_PROMPTED 标记文件 + EXPLAIN_LEVEL_SET
 * 显式设置探测),标记文件防重复。
 * @param binDir bin/ 目录路径前缀(BuildContext 注入),烘进 config 写入命令
 */
export function genExplainPrompt(binDir: string): string {
  return `## Answer detail preference (one-time)

If \`EXPLAIN_PROMPTED\` is \`no\` AND \`EXPLAIN_LEVEL_SET\` is \`false\` AND \`SESSION_KIND\` is \`interactive\`: ask once via AskUserQuestion:

> parax answers in detail by default (terms explained, outcomes framed). Keep detailed answers, or switch to terse?

Options:
- A) Keep detailed (recommended) — runs \`bun ${binDir}parax-config.ts set explain_level default\`
- B) Terse — shorter answers, no term explanations — runs \`bun ${binDir}parax-config.ts set explain_level terse\`

Run the chosen command, then always run:

\`\`\`bash
touch ~/.parax/.explain-prompted 2>/dev/null || true
\`\`\`

Tell the user once: "Change it any time with \`bun ${binDir}parax-config.ts set explain_level default\` (or \`terse\`)."

If \`EXPLAIN_PROMPTED\` is \`no\` but \`EXPLAIN_LEVEL_SET\` is \`true\` (user already chose by command — that counts as answered): don't ask, just run \`touch ~/.parax/.explain-prompted 2>/dev/null || true\`.

Skip this section if \`EXPLAIN_PROMPTED\` is \`yes\` or the session is not \`interactive\`.`;
}
