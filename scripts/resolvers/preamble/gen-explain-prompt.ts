/**
 * @fileoverview 生成前言里一次性询问回答详略的一节
 */

/**
 * 生成回答详略的询问、保存和跳过规则
 * @param binDir ParaX 命令目录表达式
 * @returns 回答详略一节
 */
export function genExplainPrompt(binDir: string): string {
    return `## Answer detail preference (one-time)

Skip this whole section, without writing the marker, if \`SESSION_KIND\` is not \`interactive\`. Also skip it if \`EXPLAIN_PROMPTED\` is \`yes\`.

If \`EXPLAIN_LEVEL_SET\` has no value, skip this optional question without writing the marker and continue independent work.

If \`EXPLAIN_PROMPTED\` is \`no\` but \`EXPLAIN_LEVEL_SET\` is \`true\` (the user already chose by command, which counts as answered): don't ask, just run \`touch "\${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted" 2>/dev/null || true\`.

If \`EXPLAIN_PROMPTED\` is \`no\` AND \`EXPLAIN_LEVEL_SET\` is \`false\`: ask once using the host's available question tool. Apply this preamble's fallback to that host tool based on its availability, the call result, and whether the question may already have been shown.
In the user's current language, ask whether to use this build's default answer style or request terse answers.
The default build includes useful term explanations and outcome context; a terse build omits those extras.
Keep option keys A and B and the commands below unchanged; write the option labels and descriptions in the
user's current language.

Options:
- A) Use this build's default answer style; keep the literal \`(recommended)\` marker on this option — runs \`bun "${binDir}parax-config.ts" set explain_level default\`
- B) Request terse answers without optional term explanations — runs \`bun "${binDir}parax-config.ts" set explain_level terse\`

While the question is still waiting for an answer, or may already have been shown, keep waiting:
run no setting command and write no marker. Once you have A or B from the user's answer or from the preamble's valid saved-preference result for this question, use that answer style for this session whether or not the save succeeds. Run the chosen command:
- It succeeds → run \`touch "\${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted" 2>/dev/null || true\`, then tell the user once, in their current language, that they can change this any time with \`bun "${binDir}parax-config.ts" set explain_level default\` or \`bun "${binDir}parax-config.ts" set explain_level terse\`.
- It fails → report the actual error and say the setting was not saved. Do not write the marker or retry the save. Continue independent work. On the next run, follow the state read at startup.`;
}
