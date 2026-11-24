/**
 * @fileoverview 生成前言里一次性询问是否写入全局路由规则的一节
 */
import {
    routingBlockForHost,
    type RoutingHost,
} from "../../../lib/routing-rules.ts";

/**
 * 生成路由规则的询问、写入和拒绝规则
 * @param binDir ParaX 命令目录表达式
 * @param hostName 目标宿主名称
 * @returns 路由设置一节
 */
export function genRoutingInjection(
    binDir: string,
    hostName = "claude",
): string {
    const host: RoutingHost = hostName === "codex" ? "codex" : "claude";
    const instructionFile = host === "codex"
        ? "${CODEX_HOME:-$HOME/.codex}/AGENTS.md"
        : "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md";
    return `## Routing Setup

If \`SESSION_KIND\` is \`spawned\`, skip this section silently.

If \`HAS_ROUTING\` is \`error\`, report \`ROUTING_STATUS\` and stop this setup.
Otherwise, report any read errors in \`ROUTING_STATUS\`, even when another file supplies routing.

If \`ROUTING_DECLINED\` has no value, skip this optional question and continue independent work.
Skip the question if \`HAS_ROUTING\` is \`yes\` or \`ROUTING_DECLINED\` is \`true\`.

If \`HAS_ROUTING\` is \`no\` AND \`ROUTING_DECLINED\` is \`false\`:
- If the preference for this question has already resolved to \`accept\`, follow the \`accept\` step without asking.
- Otherwise, ask once with ${host === "codex" ? "the host's available question tool" : "AskUserQuestion"}, in the
user's current language, whether to add the ParaX routing rules to the global instruction file or
keep invoking Skills manually. This is the registered question \`preamble-routing-injection\`: the
option labels are the stable keys \`accept\` and \`decline\`, and each option's description explains
it in the user's language. Append \`<parax-qid:preamble-routing-injection>\` to the question. Keep the
instruction file path, Skill names, and commands below unchanged. Show the target path and the full rules block below in the question.

> parax works best when the global host instruction file includes skill routing rules.

Options:
- \`accept\` (recommended) — add the routing rules below to \`${instructionFile}\`; the writer creates the file when it does not exist.
- \`decline\` — keep invoking Skills manually.

\`\`\`markdown
${routingBlockForHost(host)}
\`\`\`

If \`accept\`: run:

\`\`\`bash
bun "${binDir}parax-routing-write.ts" --host ${host}
\`\`\`

The writer skips files containing the literal text \`## Skill routing\`. Otherwise it appends the
rules and reads back the marker. If the initial read fails, it leaves the file unchanged.

Treat the write as done only when the command exits zero and prints one complete JSON object; then
report the returned \`path\` and whether the rules were added (\`changed: true\`) or already present (\`changed: false\`). On any failure, report the error and do not say
routing was enabled.

If \`decline\`: run \`bun "${binDir}parax-config.ts" set routing_declined true\`.
If saving succeeds, explain how to re-enable the offer with \`bun "${binDir}parax-config.ts" set routing_declined false\`.
If saving fails, report the error, honor the decline for this session and continue the original task.`;
}
