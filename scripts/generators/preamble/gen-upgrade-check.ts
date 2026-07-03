/**
 * @fileoverview 版本升级提示:JUST_UPGRADED/UPGRADE_AVAILABLE 两种提示 + snooze。
 * 更新开关=parax-config update_check false 可关闭检测。
 */
export function genUpgradeCheck(): string {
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

If A: run \`npm update -g parax\`, write the old version number to \`~/.parax/just-upgraded-from\`, then tell the user "Upgraded. Restart your Claude Code session for changes to take effect."

If B/C/D: run \`echo "<new> <level> $(date +%s)" > ~/.parax/update-snoozed\` (use the numeric level: 1/2/3).

After upgrade prompts, continue with the current task — do NOT halt.`;
}
