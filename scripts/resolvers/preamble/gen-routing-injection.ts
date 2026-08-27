/**
 * @fileoverview 构建首次运行时的宿主感知路由配置提议
 */
import {routingBlock} from "../../../lib/skill-routing.ts";

/**
 * 生成前言阶段的路由和协作产物配置提议
 *
 * 由 autoplan codegraph codex design-consultation design-html design-review design-shotgun
 * implement learn parax-upgrade plan plan-case plan-design-review plan-eng-review plan-review
 * plan-tune qa qa-only review 和 ship Skills 消费
 * @param _tier 前言层级
 * @param binDir ParaX 命令目录表达式
 * @param hostName 目标宿主名称
 * @returns 宿主感知的配置提议和写入命令
 */
export function genRoutingInjection(
    _tier: number,
    binDir: string,
    hostName = "claude",
): string {
    const host = hostName === "codex" ? "codex" : "claude";
    const projectFile = host === "codex" ? "AGENTS.md" : "CLAUDE.md";
    const globalFile = host === "codex"
        ? "${CODEX_HOME:-$HOME/.codex}/AGENTS.md"
        : "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md";
    return `## Routing and Artifact Setup

If \`SESSION_KIND\` is \`spawned\` or \`headless\`, skip this section silently.

If \`ROUTING_STATUS\` is \`missing\`, first run:

\`\`\`bash
bun ${binDir}parax-artifacts.ts status
\`\`\`

Then use AskUserQuestion:

> Choose where ParaX routing rules and future collaboration artifacts should live. Routing,
> artifact storage, and branch naming remain independent settings after this preset.

Options:
- A) This machine only (recommended) — write routing to \`${globalFile}\` and keep collaboration artifacts under the project SLUG
- B) Share with the team — write routing to \`${projectFile}\` and project collaboration paths
- C) Manual invocation — do not enable automatic routing and do not move existing artifacts

The exact managed block is:

\`\`\`markdown
${routingBlock(host)}
\`\`\`

For A, the target artifact scope is \`local\`; for B it is \`shared\`. If the reported current
scope differs from that target, ask whether to migrate portable artifacts now, switch future writes
without moving existing files, or cancel. Migration is recommended. Never infer consent to move or
delete files.

After that decision, run the matching commands:

\`\`\`bash
# A, migrate now
bun ${binDir}parax-routing.ts preset --host ${host} --mode local
bun ${binDir}parax-artifacts.ts set --scope local --migrate

# A, future writes only
bun ${binDir}parax-routing.ts preset --host ${host} --mode local
bun ${binDir}parax-artifacts.ts set --scope local

# B, migrate now
bun ${binDir}parax-routing.ts preset --host ${host} --mode shared
bun ${binDir}parax-artifacts.ts set --scope shared --migrate

# B, future writes only
bun ${binDir}parax-routing.ts preset --host ${host} --mode shared
bun ${binDir}parax-artifacts.ts set --scope shared

# C
bun ${binDir}parax-routing.ts preset --host ${host} --mode manual
\`\`\`

When the current artifact scope already matches A or B, run only the matching routing preset and an
unchanged artifact set; do not ask about migration. C changes routing only. None of these choices
creates or switches a branch, stages files, commits, pushes, opens a PR/MR, or merges. Report every
changed path. Project files written by B remain uncommitted until the user explicitly performs a Git
operation or invokes Ship.

Skip unless \`ROUTING_STATUS\` is \`missing\`. Reconfigure later with the public \`parax routing\`
and \`parax artifacts\` commands.`;
}
