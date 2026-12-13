/**
 * @fileoverview 生成每个带前言的 Skill 最先执行的启动脚本
 */

/**
 * 生成读取运行环境并逐行打印状态值的启动脚本
 * @param binDir ParaX 命令目录表达式
 * @param hostName 目标宿主名称
 * @param tier 前言等级，默认二级
 * @returns 启动脚本和报错后的处理说明
 */
export function genPreambleBash(
    binDir: string,
    hostName = "claude",
    tier = 2,
): string {
    const host = hostName === "codex" || hostName === "agy" ? hostName : "claude";
    const skipped = tier === 1 ? "upgrade and routing prompts" : "upgrade and routing prompts, Context Recovery, and Prior Decisions";
    return `## Preamble (run first)

\`\`\`bash
if [ ! -f "${binDir}parax-preamble-start.ts" ]; then
  echo "PARAX_RUNTIME: unavailable (${binDir}parax-preamble-start.ts not found)"
  exit 0
fi
bun "${binDir}parax-preamble-start.ts" --host ${host}
\`\`\`

In any new shell that uses \`$SLUG\`, set it to the value printed on the \`SLUG:\` line.

If startup reports \`PARAX_RUNTIME: unavailable\`, use spawned mode when \`PARAX_SESSION_KIND=spawned\`; otherwise use interactive mode. Skip ${skipped}. Tell the user how to repair or reinstall the runtime, then continue with authorized work that does not need it.

If startup exits with \`ERROR:\`, report its stdout and stderr. Use interactive mode for the remaining instructions. Skip ${skipped} for this run. Continue with authorized work that does not need the missing state.`;
}
