/**
 * @fileoverview 反偷懒警告条。
 *
 * 拦一种偷懒:评审查到了问题,不用 AskUserQuestion 一条条问用户,
 * 直接把结论全写进评审报告交差——用户连拍板的机会都没有。
 * 这段文字规定:有任何发现,必须先弹窗问完,才准写报告;
 * 只有全程零发现,才允许不弹窗直接给结论。
 *
 * 谁在用:本函数的通用版注入 plan-arch-review 和 review 两个 skill。
 * 另外两处不走这里,在自己模板里手写了更贴身的版本——
 * plan-review 写明了它的报告怎么落,implement 盯的是测试纪律
 * (不许删测试凑绿)。review 在"报告落盘"一步还带第二份,
 * 那份守写报告的瞬间,这份守下裁决的瞬间,分工不同,不是重复。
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
