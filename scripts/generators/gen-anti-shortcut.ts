/**
 * @fileoverview 反偷懒条款 resolver——注入到 plan-arch-review/review。
 * plan-review 与 implement 不走本 token:各自模板内联了定制变体(方案评审版
 * 点名评审报告,实现版盯测试纪律)。review 另在仪表盘落盘段带一份定制版,
 * 守的是报告写入那一步——通用版守裁决,两份各有岗位。
 * 评审的记录(plan/plan-arch-review 的 PARAX REVIEW REPORT、review 的评审文件)是交互式评审的产出,
 * 不是它的替身。有发现却不走 AskUserQuestion 直接把发现倒进记录,正是要防的失败模式。
 */
export function genAntiShortcut(): string {
    return `**Anti-shortcut clause:** The recorded verdict is the OUTPUT of the interactive review,
not a substitute for it. Finding issues and dumping them straight into that record —
without walking the user through them via AskUserQuestion — is the precise failure mode this
clause exists to block. If you have ANY non-trivial finding, the path from finding to verdict
goes THROUGH AskUserQuestion. Zero findings in every dimension is the only path to a verdict
that bypasses AskUserQuestion. If you catch yourself wanting to record the verdict with
unresolved findings before asking, stop and call AskUserQuestion now — that is the shortcut,
recognize it. The same rule forbids the other shortcuts: deleting or weakening a test to make
the suite green, narrowing a check so it can no longer fire, or marking a box ticked without
doing the work behind it.`;
}
