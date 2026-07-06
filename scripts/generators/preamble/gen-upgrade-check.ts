/**
 * @fileoverview 版本升级提示:JUST_UPGRADED/UPGRADE_AVAILABLE 两种提示 + snooze + 永久关闭。
 * 更新开关=parax-config update_check false;关闭出口做成提问选项并告知重开命令,
 * 用户不用翻代码才知道有这个开关。
 * @param binDir bin/ 目录路径前缀(BuildContext 注入),烘进 config 开关命令
 */
export function genUpgradeCheck(binDir: string): string {
  return `## Upgrade check

If \`SESSION_KIND\` is \`spawned\` or \`headless\`, skip this section silently.

If the preamble output shows \`JUST_UPGRADED <from> <to>\`: print "Running parax v{to} (just updated!)." Do NOT halt the current task.

If the preamble output shows \`UPGRADE_AVAILABLE <old> <new>\`: inform the user once via AskUserQuestion:

> parax v<new> is available (you have v<old>). Upgrade now?

Options:
- A) Yes, upgrade now (recommended) — runs \`npm update -g parax\`, writes \`JUST_UPGRADED\` marker, continues
- B) Remind me tomorrow — writes snooze level 1 (24h)
- C) Remind me in 2 days — writes snooze level 2 (48h)
- D) Remind me in a week — writes snooze level 3+ (7d)
- E) Never ask again — disables the update check entirely

If A: run \`npm update -g parax\`, write the old version number to \`~/.parax/just-upgraded-from\`, then tell the user "Upgraded. Restart your Claude Code session for changes to take effect."

If B/C/D: run \`echo "<new> <level> $(date +%s)" > ~/.parax/update-snoozed\` (use the numeric level: 1/2/3).

If E: run \`bun ${binDir}parax-config.ts set update_check false\`, then tell the user "Update checks disabled. Run \`bun ${binDir}parax-config.ts set update_check true\` to re-enable."

After upgrade prompts, continue with the current task — do NOT halt.`;
}
