/**
 * @fileoverview 第一次用的时候问一句:回答要详细的还是省话的。只问一次。
 *
 * parax 默认答得比较详细(名词会加注、会说清对用户的影响)。有人嫌啰嗦,
 * 所以第一次交互会话问一次让他选。
 *
 * 有个细节是有意的:**两个答案都要显式写进配置**,选"保持默认"也写。不然
 * 配置里那个键一直空着,下次开场白探到"没设过"就又问一遍。
 *
 * 三个条件同时满足才问:没问过、用户自己也没设过这个键、而且是有人看着的会话。
 * 用户自己设过 = 等于已经答过,不问。问完 touch 一个标记文件,防止重复问。
 *
 * 消费方(带开场白的 12 个 skill,全都有):
 * - plan
 * - plan-review
 * - plan-eng-review
 * - plan-case
 * - autoplan
 * - implement
 * - review
 * - codex
 * - codegraph
 * - plan-tune
 * - learn
 * - parax-upgrade
 *
 * @param binDir bin/ 目录的路径前缀,用来拼写配置的命令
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
