/**
 * @fileoverview 反偷懒警告条(注入文本)。
 *
 * 拦一种偷懒:评审查到了问题,不用 AskUserQuestion 一条条问用户,
 * 直接把结论全写进评审报告交差。这段文字规定:有任何发现,先弹窗
 * 问完才准写报告;只有全程零发现,才允许不弹窗直接给结论。
 *
 * 消费方:
 * - plan-arch-review — 本文件通用版({{ANTI_SHORTCUT}})
 * - review           — 本文件通用版;报告落盘段另有一份定制版(gen-review-dashboard.ts)
 * - plan-review      — 不走本文件;模板内联定制版,点名评审报告的写法
 * - implement        — 不走本文件;模板内联定制版,盯测试纪律(不许删测试凑绿)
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
