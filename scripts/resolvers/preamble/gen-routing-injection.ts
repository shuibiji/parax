/**
 * @fileoverview 生成前言里一次性询问是否写入全局路由规则的一节
 */
import {routingBlockForHost} from "../../../lib/routing-rules.ts";

/**
 * 生成路由规则的询问、写入和拒绝规则
 * @param binDir ParaX 命令目录表达式
 * @param hostName 目标宿主名称
 * @param tier 前言等级
 * @returns 路由设置一节
 */
export function genRoutingInjection(binDir: string, hostName = "claude", tier: number): string {
    const host = hostName === "codex" ? "codex" : "claude";
    const routingQuestion = tier === 1
        ? "Ask once in chat, in the user's language: add these rules to that file (recommended), or keep invoking skills manually? Wait for the user's answer."
        : "Follow AskUserQuestion Format and ask once in the user's language: add these rules to that file (recommended), or keep invoking skills manually?";
    return `## Routing Setup

If \`SESSION_KIND\` is \`spawned\`, skip this section silently. Otherwise, report any routing or preference read error from stderr, even if another file supplies the rules. Ask only when \`HAS_ROUTING\` is \`no\` and \`ROUTING_DECLINED\` is \`false\`. A blank preference skips the offer for this run.

Before asking, show the exact \`global.path\` from \`ROUTING_STATUS\` and the full rules below.

\`\`\`markdown
${routingBlockForHost(host)}
\`\`\`

${routingQuestion}

If the user explicitly accepts, run:
\`\`\`bash
bun "${binDir}parax-routing-write.ts" --host ${host}
\`\`\`
On success, report the returned \`path\` and whether the rules were added (\`changed: true\`) or already present (\`changed: false\`). On exit 1, report the writer's error and continue the original task.

If the user declines, run \`bun "${binDir}parax-config.ts" set routing_declined true\`. If saved, tell them they can restore the offer with \`bun "${binDir}parax-config.ts" set routing_declined false\`. If saving fails, report the error, honor the decline for this session and continue the original task.`;
}
