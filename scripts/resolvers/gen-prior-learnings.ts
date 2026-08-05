/**
 * @fileoverview 提醒模型:动手前先搜一遍这个项目以前记下的经验。
 *
 * 贴在 skill 开头,让模型先去 learnings.jsonl 捞历史记录,别把踩过的坑再踩
 * 一遍。不带查询词时按有效置信度取前 10 条(同分才比时间)。要缩小范围就加
 * --query 传内容关键词——匹配的是经验的标题、正文和文件路径;记录方那个
 * skill 字段不参与匹配,所以拿技能名当查询词是搜不到的。命中了要在输出里写
 * 一行 "Prior learning applied",让人看得见是哪条经验起了作用。
 *
 * 模板里写 {{PRIOR_LEARNINGS}},构建时换成这个函数的返回值。
 *
 * 消费方(9 个):
 * - plan
 * - plan-review
 * - plan-eng-review
 * - plan-case
 * - autoplan
 * - implement
 * - review
 * - ship(在 plan-completion 分段里,带发版关键词收窄)
 * - learn
 * 和记录段(CAPTURE_LEARNINGS)的名单差两处:learn 只搜不记,codegraph 只记不搜。
 */
export function genPriorLearnings(): string {
    return `_Prior learnings_: load prior entries via \`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search --limit 10\` (top entries by effective confidence). To narrow, add \`--query "content keywords"\` — words that would appear in a learning's key/insight/files; skill names are not searchable. When one informs a step, note "Prior learning applied: [key] (confidence N/10, from [date])".

**Cross-project search (ask once, then remember).** Skip this whole paragraph when
\`SESSION_KIND\` is \`spawned\` or \`headless\` — nobody is there to answer. Otherwise:

\`\`\`bash
bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts is-set cross_project_learnings
\`\`\`

Use \`is-set\`, NOT \`get\`: \`get\` falls back to the default, so it cannot tell
"never asked" from "asked, and they chose the default" — with \`get\` this question
would never fire.

- prints \`false\` (never asked) → ask once via AskUserQuestion:

  > parax can also search learnings recorded in your OTHER projects on this machine.
  > Only entries you stated yourself cross over — observations and inferences from
  > other codebases stay put. Nothing leaves this machine. Useful for solo work;
  > skip it if you work across client codebases where bleed-through matters.

  Options:
  - A) Search other projects too (recommended for solo work)
  - B) Keep learnings scoped to this project

  Run the matching command, then continue:
  \`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts set cross_project_learnings true\`
  (A) or \`… set cross_project_learnings false\` (B).

- prints \`true\` (already answered) → do not ask again.

Then read the value and search accordingly:
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get cross_project_learnings\` —
\`true\` → add \`--cross-project\` to the search command above; \`false\` → leave it off.`;
}
