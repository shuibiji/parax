/**
 * @fileoverview 版本升级提示:检测 npm 有新版本时提示用户更新。
 */
export function genUpgradeCheck(): string {
    return `## Upgrade check

If the preamble output shows \`UPGRADE_AVAILABLE <old> <new>\`: inform the user once:

> parax v<old> is installed. v<new> is available. Run \`npm update -g parax\` to upgrade.

Do NOT auto-upgrade. The update remains the user's responsibility. Continue with the current task after the heads-up.`;
}
