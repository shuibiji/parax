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

If \`EXPLAIN_PROMPTED\` is \`no\` but \`EXPLAIN_LEVEL_SET\` is \`true\` (the user already chose by command, which counts as answered): don't ask, just run \`touch "\${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted"\`.

If \`EXPLAIN_PROMPTED\` is \`no\` AND \`EXPLAIN_LEVEL_SET\` is \`false\`:
- If the preamble has already supplied a valid A or B for this question, use it without asking.
- Otherwise, ask once using the host's available question tool. Apply this preamble's fallback to that host tool based on its availability, the call result, and whether the question may already have been shown. Ask in the user's current language whether to keep this build's default answer style or use terse answers.

A keeps this build's answer style, including any explanations of unfamiliar terms and context about outcomes it already provides. B requests short answers without those extras.
Keep option keys A and B and the commands below unchanged; write the option labels and descriptions in the
user's current language.

Options:
- A) Use this build's default answer style; keep the literal \`(recommended)\` marker on this option.
- B) Request terse answers without optional term explanations — runs \`bun "${binDir}parax-config.ts" set explain_level terse\`

While the question is still waiting for an answer, or may already have been shown, keep waiting:
run no setting command and write no marker. Once you have A or B from the user's answer or from the preamble's valid saved-preference result for this question, use that answer style for this session.
For A, leave \`explain_level\` unset. For B, run the terse command above. If that save fails, report the actual error and say the setting was not saved. Do not write the marker or retry the save. Continue independent work with terse answers. On the next run, follow the state read at startup.

After A or a successful B save, run \`touch "\${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted"\`, then tell the user once, in their current language, that they can change this any time with \`bun "${binDir}parax-config.ts" set explain_level default\` or \`bun "${binDir}parax-config.ts" set explain_level terse\`.

If either marker command fails, report the actual error and say the marker was not written. For a first-time A choice, explain that the default style still applies. For an existing setting or a successful B save, explain that the saved setting still applies. Continue without retrying.`;
}
