/**
 * @fileoverview 版本升级提示:检测 JUST_UPGRADED/UPGRADE_AVAILABLE 信号,
 * 有新版则路由到 parax-upgrade 技能执行完整升级流程(对齐参照实现:
 * preamble 只做轻检测+路由,4 选项/auto_upgrade/snooze 逻辑住在升级技能里)。
 * @param pluginRootVar CLAUDE_PLUGIN_ROOT 的值,烘进技能路径
 */
export function genUpgradeCheck(pluginRootVar: string): string {
  return `## Upgrade check

If \`SESSION_KIND\` is \`spawned\` or \`headless\`, skip this section silently.

If the preamble output shows \`JUST_UPGRADED <from> <to>\`: print "Running parax v{to} (just updated!)." Do NOT halt the current task.

If the preamble output shows \`UPGRADE_AVAILABLE <old> <new>\`: read \`${pluginRootVar}/skills/parax-upgrade/SKILL.md\` and follow its "Inline upgrade flow" (auto-upgrade if configured, otherwise AskUserQuestion with the 4 options, write snooze state if declined).

After upgrade prompts, continue with the current task — do NOT halt.`;
}
