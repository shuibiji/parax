/**
 * @fileoverview 历史经验检索段(注入文本)。
 *
 * 每个 skill 开场时提醒 LLM:动手前先翻本项目的 learnings.jsonl,别把踩过的
 * 坑再踩一遍。默认不带查询词:按有效置信度降序取前 10(同分才比时间)。要缩小
 * 范围时用 --query 传内容关键词——匹配经验的标题/正文/文件路径;记录方 skill
 * 字段不参与匹配,所以技能名不是有效查询词。命中后引用"Prior learning applied"
 * 行以便追溯。
 *
 * 消费方(模板写 {{PRIOR_LEARNINGS}},构建时替换成本函数返回的提醒段):
 * - plan / plan-review / plan-eng-review / plan-case / autoplan / implement /
 *   review / learn — 八个 skill 注入同一段。与经验捕获段基本同名单:干真活的都带;
 *   learn 本身是经验库的读侧界面所以带查不带记,codegraph 只记结构发现所以
 *   带记不带查。
 *
 * token 名 PRIOR_LEARNINGS 读作"先看看以前学到过什么"。
 */
export function genPriorLearnings(): string {
    return `_Prior learnings_: load prior entries via \`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search <slug> --limit 10\` (top entries by effective confidence). To narrow, add \`--query "content keywords"\` — words that would appear in a learning's key/insight/files; skill names are not searchable. When one informs a step, note "Prior learning applied: [key] (confidence N/10, from [date])".`;
}
