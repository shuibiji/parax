/**
 * @fileoverview 有新版本时提醒一句,但绝不打断手头的活。
 *
 * 开场白的 bash 块顺手查了版本,把结果 echo 出来。这段教模型怎么读那个结果:
 * 刚升完 → 报一句"现在跑的是新版";有新版可升 → 去读 parax-upgrade 那个 skill
 * 照它的流程走(怎么升、怎么问、用户不想升怎么记,全在那边,这里不重复);
 * 无人值守的会话 → 整段跳过,没人看提示。不管哪条,提示完都接着干原来的活——
 * 升级是顺带的事,不是拦路的闸。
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
 * - learn
 * - plan-tune
 * - parax-upgrade
 *
 * @param pluginRootVar CLAUDE_PLUGIN_ROOT 的值,用来拼出升级技能的路径
 */
export function genUpgradeCheck(pluginRootVar: string): string {
  return `## Upgrade check

If \`SESSION_KIND\` is \`spawned\` or \`headless\`, skip this section silently.

If the preamble output shows \`JUST_UPGRADED <from> <to>\`: print "Running parax v{to} (just updated!)." Do NOT halt the current task.

If the preamble output shows \`UPGRADE_AVAILABLE <old> <new>\`: read \`${pluginRootVar}/skills/parax-upgrade/SKILL.md\` and follow its "Inline upgrade flow" (auto-upgrade if configured, otherwise AskUserQuestion with the 4 options, write snooze state if declined).

After upgrade prompts, continue with the current task — do NOT halt.`;
}
