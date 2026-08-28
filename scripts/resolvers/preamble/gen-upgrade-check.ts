/**
 * @fileoverview 构建前言中的版本升级提醒规则
 */

/**
 * 生成前言阶段的版本升级提醒规则
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review upgrade plan-eng-review design-shotgun codegraph plan-design-review
 * design-html implement 和 learn Skills 消费
 * @param runtimeRootVar ParaX 运行时根目录表达式
 * @returns 版本状态处理与继续当前任务的规则
 */
export function genUpgradeCheck(runtimeRootVar: string): string {
    return `## Upgrade check

If \`SESSION_KIND\` is \`spawned\` or \`headless\`, skip this section silently.

If the preamble output shows \`JUST_UPGRADED <from> <to>\`: tell the user in their current language
that ParaX is now running v{to} and was just updated. Keep the version value unchanged. Do NOT halt
the current task.

If the preamble output shows \`UPGRADE_AVAILABLE <old> <new>\`: read \`${runtimeRootVar}/skills/upgrade/SKILL.md\` and follow its "Inline upgrade flow" (auto-upgrade if configured, otherwise AskUserQuestion with the 4 options, write snooze state if declined).

After upgrade prompts, continue with the current task — do NOT halt.`;
}
