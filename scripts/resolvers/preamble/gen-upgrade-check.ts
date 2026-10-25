/**
 * @fileoverview 生成前言里处理刚升级和有新版本的一节
 */

/**
 * 生成根据启动脚本的升级行告知用户或进入内联升级流程的规则
 * @param runtimeRootVar ParaX 运行时目录表达式
 * @returns 升级检查一节
 */
export function genUpgradeCheck(runtimeRootVar: string): string {
    return `## Upgrade check

If \`SESSION_KIND\` is \`spawned\`, skip this section silently.

If the preamble output shows \`JUST_UPGRADED <from> <to>\`: tell the user in their current language
that ParaX is now running v{to} and was just updated. Keep the version value unchanged. Do NOT halt
the current task.

If the preamble output shows \`UPGRADE_AVAILABLE <old> <new>\`: read \`${runtimeRootVar}/skills/upgrade/SKILL.md\` and follow its "Inline upgrade flow" (auto-upgrade if configured, otherwise AskUserQuestion with the 4 options, write snooze state if declined).

When the inline flow finishes, return to the current task and continue according to its result.`;
}
