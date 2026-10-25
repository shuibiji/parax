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

If \`HAS_ROUTING\` is \`error\`, the global or project instruction file could not be parsed. Report
\`ROUTING_STATUS\` and stop this setup; do not treat a malformed routing section as absent.

If \`HAS_ROUTING\` is \`no\` AND \`ROUTING_DECLINED\` is \`false\`: ask once with AskUserQuestion, in the
user's current language, whether to add the ParaX routing rules to the global instruction file or
keep invoking Skills manually. This is the registered question \`preamble-routing-injection\`: the
option labels are the stable keys \`accept\` and \`decline\`, and each option's description explains
it in the user's language. Append \`<parax-qid:preamble-routing-injection>\` to the question. Keep the
instruction file path, Skill names, and commands below unchanged.

> parax works best when the global host instruction file includes skill routing rules.

Options:
- \`accept\` (recommended) — add the routing rules below to \`${instructionFile}\`; the writer creates the file when it does not exist.
- \`decline\` — keep invoking Skills manually.

If \`accept\`: run:

\`\`\`bash
bun ${binDir}parax-routing-write.ts --host ${host}
\`\`\`

The writer appends this fixed block to the global instruction file and reads the file back to
confirm it. When the same block is already there it does not write it again; when the file has a
problem it leaves the file unchanged and stops with an error:

\`\`\`markdown
${routingBlockForHost(host)}
\`\`\`

Treat the write as done only when the command exits zero and prints one complete JSON object; then
report the instruction file path from that JSON. On any failure, report the error and do not say
routing was enabled.

If \`decline\`: run \`bun ${binDir}parax-config.ts set routing_declined true\` and say they can re-enable with \`bun ${binDir}parax-config.ts set routing_declined false\`.

Skip this section if \`HAS_ROUTING\` is \`yes\` or \`ROUTING_DECLINED\` is \`true\`.`;
}
