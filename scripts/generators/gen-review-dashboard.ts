/**
 * @fileoverview 评审状态速览——注入到 review/arch-review。
 * 评审写完后读台账,打印三类评审最新状态 + 闭环判定 + 陈旧检测。
 * 闭环判据 = review 记录的 codeReviewClean 字段(与 /plan 读同一条台账记录)。
 */
export function genReviewDashboard(): string {
  return `## 评审状态

评审记录写完后,读台账并打印状态表:

\`cat ~/.parax/projects/<slug>/$(git branch --show-current)-reviews.jsonl\`

取每类(plan-review / arch-review / review)最新一条;7 天前记录忽略。

\`\`\`
+====================================================================+
|                         REVIEW STATUS                              |
+====================================================================+
| Review        | Runs | Last Run            | Status    | Stage     |
|---------------|------|---------------------|-----------|-----------|
| plan-review   |  1   | 2026-03-16 15:00    | clean     | plan      |
| arch-review    |  1   | 2026-03-16 15:02    | clean     | plan(code)|
| review        |  1   | 2026-03-16 16:10    | clean     | post-impl |
+====================================================================+
| VERDICT: DONE — review clean, requirement closed                  |
+====================================================================+
\`\`\`

**闭环判定(终点是 /review,没有 /ship)。** 读取 \`cat {branch}-reviews.jsonl\` 输出的
\`codeReviewClean\` 字段,不肉眼判 raw 行上的 status(clean 行夹未解决计数不是真通过):
- **DONE** — \`codeReviewClean\` 为 true(最新 \`review\` 记录 clean 且不自相矛盾),7 日内。
- **IN PROGRESS** — 尚无 clean 的 \`review\` 记录(\`codeReviewClean\` false 且最新
  \`review\` 不是 issues_found)。列出计划还欠什么评审:plan-review / arch-review 是计划阶段
  必审;review 收口闭环。
- **OPEN ISSUES** — 最新 \`review\` 记录为 issues_found,或 clean 但自相矛盾
  (\`codeReviewClean\` false):有未解决发现。

**陈旧检测:** 记录的 \`commit\` 与当前 HEAD 不同 → 跑
\`git rev-list --count <stored-commit>..HEAD\` 标注 "可能陈旧 — 评审后 N 个提交"。
所有记录在 HEAD → 不标陈旧。`;
}
