/**
 * @fileoverview preamble 段:插件自检(TIER1 全员)。
 * 只做一件事:入口确认插件装好了,没装就停。各 skill 不再各自手写这一步。
 */
export function genPreambleSelfcheck(_tier: number): string {
  return `Self-check: verify \`\${CLAUDE_PLUGIN_ROOT}\` exists and contains a \`bin/\` directory.
If not → stop. "Plugin not installed."`;
}
