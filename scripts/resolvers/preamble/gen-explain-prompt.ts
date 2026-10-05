/**
 * @fileoverview 构建前言中的回答详略偏好设置
 */

/**
 * 生成前言阶段的一次性回答详略选择
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review upgrade plan-eng-review design-shotgun codegraph plan-design-review
 * design-html implement 和 learn Skills 消费
 * @param binDir ParaX 命令目录表达式
 * @returns 详略偏好的询问保存与跳过规则
 */
export function genExplainPrompt(binDir: string): string {
    return `## Answer detail preference (one-time)

If \`EXPLAIN_PROMPTED\` is \`no\` AND \`EXPLAIN_LEVEL_SET\` is \`false\` AND \`SESSION_KIND\` is \`interactive\`: ask once via AskUserQuestion.

Ask in the user's current language whether to keep detailed answers or switch to terse. Explain that
ParaX defaults to detailed answers, including useful term explanations and outcome context. Keep
option keys A and B and the commands below unchanged. Write the option labels and descriptions in
the user's current language.

Options:
- A) The option meaning keep detailed; keep the literal \`(recommended)\` marker on this option — runs \`bun ${binDir}parax-config.ts set explain_level default\`
- B) The option meaning terse with shorter answers and no optional term explanations — runs \`bun ${binDir}parax-config.ts set explain_level terse\`

Run the chosen command, then always run:

\`\`\`bash
touch "\${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted" 2>/dev/null || true
\`\`\`

Tell the user once, in their current language, that they can change this setting any time with
\`bun ${binDir}parax-config.ts set explain_level default\` or the corresponding \`terse\` command.

If \`EXPLAIN_PROMPTED\` is \`no\` but \`EXPLAIN_LEVEL_SET\` is \`true\` (user already chose by command — that counts as answered): don't ask, just run \`touch "\${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted" 2>/dev/null || true\`.

Skip this section if \`EXPLAIN_PROMPTED\` is \`yes\` or the session is not \`interactive\`.`;
}
