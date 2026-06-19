/**
 * @fileoverview 反偷懒条款 resolver——注入到 review/scenarios/implement。
 * 评审的产物文件是交互式评审的产出,不是它的替身。有发现却不走 AskUserQuestion
 * 直接把发现倒进文件,正是要防的失败模式。
 */
export function genAntiShortcut(): string {
  return `**Anti-shortcut clause:** The verdict file is the OUTPUT of the interactive review,
not a substitute for it. Finding issues and dumping them straight into the verdict file —
without walking the user through them via AskUserQuestion — is the precise failure mode this
clause exists to block. If you have ANY non-trivial finding, the path from finding to verdict
goes THROUGH AskUserQuestion. Zero findings in every dimension is the only path to a verdict
that bypasses AskUserQuestion. If you catch yourself wanting to write the verdict with
unresolved findings before asking, stop and call AskUserQuestion now — that is the shortcut,
recognize it. The same rule forbids the other shortcuts: deleting or weakening a test to make
the suite green, narrowing a check so it can no longer fire, or marking a box ticked without
doing the work behind it.`;
}
