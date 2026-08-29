/**
 * @fileoverview 构建项目首次运行时的宿主路由提议
 */
import {
    routingBlockForHost,
    type RoutingHost,
} from "../../../lib/routing-rules.ts";

/**
 * 生成前言阶段的宿主路由提议
 *
 * 由 autoplan codegraph codex design-consultation design-html design-review design-shotgun
 * implement learn upgrade plan plan-case plan-design-review plan-eng-review plan-review
 * plan-tune qa qa-only review 和 ship Skills 消费，用于首次添加全局路由或记录拒绝选择
 * @param _tier 前言层级
 * @param binDir ParaX 命令目录表达式
 * @param hostName 目标宿主名称
 * @returns 路由提议和写入规则
 */
export function genRoutingInjection(
    _tier: number,
    binDir: string,
    hostName = "claude",
): string {
    const host: RoutingHost = hostName === "codex" ? "codex" : "claude";
    const instructionFile = host === "codex"
        ? "${CODEX_HOME:-$HOME/.codex}/AGENTS.md"
        : "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md";
    const routingBlock = routingBlockForHost(host);
    return `## Routing Setup

If \`SESSION_KIND\` is \`spawned\` or \`headless\`, skip this section silently.

If \`HAS_ROUTING\` is \`error\`, the TypeScript parser rejected the global or project instruction
file. Report \`ROUTING_STATUS\` and stop this setup; do not treat a malformed routing section as absent.

If \`HAS_ROUTING\` is \`no\` AND \`ROUTING_DECLINED\` is \`false\`:
The production writer creates the global host instruction file when needed.

Ask in the user's current language whether to add global routing or invoke Skills manually. Keep option
keys A and B, the instruction file path, Skill names, and commands below unchanged.

Use AskUserQuestion:

> parax works best when the global host instruction file includes skill routing rules.

Options:
- A) Add routing rules to \`${instructionFile}\` (recommended)
- B) No thanks, I'll invoke skills manually

If A: run:

\`\`\`bash
bun ${binDir}parax-routing-write.ts --host ${host}
\`\`\`

The writer appends the fixed block under a cross-process lock, publishes it atomically, and
strictly reads the complete file back. A canonical existing block returns \`changed: false\`.
A duplicate, noncanonical, linked, unreadable, or malformed instruction file stops without
changing its bytes. The fixed block is:

\`\`\`markdown
${routingBlock}
\`\`\`

The command must exit zero with one closed JSON object before its result is used. On any failure,
report the error and do not say routing was enabled. After success, report the global instruction
file path from the command's JSON output.

If B: run \`bun ${binDir}parax-config.ts set routing_declined true\` and say they can re-enable with \`bun ${binDir}parax-config.ts set routing_declined false\`.

This only happens once. Skip if \`HAS_ROUTING\` is \`yes\` or \`ROUTING_DECLINED\` is \`true\`.`;
}
