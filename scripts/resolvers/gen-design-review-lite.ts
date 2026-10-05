/**
 * @fileoverview 构建发布阶段的轻量设计检查说明
 */

/**
 * 生成发布阶段的轻量设计检查说明
 *
 * 由 ship Skill 在前端差异存在时消费
 * @returns 静态前端差异检查与台账写入规则
 */
export function genDesignReviewLite(): string {
    return `## Design Review Lite — frontend diffs only

Run this inline section only when the Ship diff contains user-visible frontend files or design-system
changes. Backend-only, docs-only, test-only, and generated metadata diffs skip it without a ledger row.

This is a static diff pass, not a browser review. Run \`bun \${PARAX_ROOT}/bin/parax-design.ts system check\` and use the
closed result only after exit zero. \`status:"missing"\` means there is no optional root Design
constraint. \`status:"canonical"\` returns the validated \`content\` and eight fixed \`sections\` for
this pass. Any nonzero result means the root candidate is malformed or unreadable: STOP instead of
treating it as absent. Do not read the returned \`target\` or root \`DESIGN.md\` directly. Then read
the exact changed components/styles/templates and relevant tests. Check:

1. design-token and root Design/Plan direction consistency;
2. semantic structure, labels, focus order, keyboard reachability, and obvious contrast defects;
3. responsive rules, overflow, clipping, tap targets, fixed positioning, and reduced-motion handling;
4. loading, empty, error, disabled, hover, focus, and validation states changed by the diff;
5. accidental font, color, spacing, radius, shadow, and motion drift;
6. whether the diff removes or bypasses existing visual or interaction tests.

Send mechanically provable defects into Ship's normal Fix-First loop and rerun the affected free
tests. Do not call a visual preference a defect from source alone. For hierarchy, polish, cross-page
consistency, or rendered interaction judgment, report the exact surface and recommend
\`/design-review\` against a running page.

After the static pass and any Fix-First reruns, write exactly one branch-scoped row:

\`\`\`bash
echo '{"type":"design-review-lite","status":"<clean|issues_found>","frontend_files":N,"mechanical_issues":N,"unresolved_visual_recommendations":N}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
\`\`\`

Substitute every placeholder from this pass. \`status\` is \`clean\` only when no proven mechanical
defect remains; visual recommendations stay counted separately and do not become source-only defects.
The row must omit \`plan\`: this evidence belongs to the current branch and commit. Never write
\`type:"plan-design-review"\` or \`type:"design-review"\` for this static pass, and never claim that a
browser, screenshot comparison, or full Design review ran.`;
}
