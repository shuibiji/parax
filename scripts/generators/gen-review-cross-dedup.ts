/**
 * @fileoverview 跨评审发现去重——注入到 review(代码路径)。
 * 同一分支反复评审时,用户上次主动跳过的发现且文件未再动,本轮不再打扰。
 * 真相源 = {branch}-reviews.jsonl 的 findings[] 结构化台账;人读 md 不参与去重。
 */
export function genReviewCrossDedup(): string {
  return `## 跨评审去重

在给本轮发现分类前,先查用户以往是否主动跳过过同一条——改了的东西重提合理,
没改过的东西反复提是噪音。

1. 读机器台账(不读人读报告):
   \`cat ~/.tenet/projects/<slug>/$(git branch --show-current)-reviews.jsonl\`

2. 从每条记录的 \`findings\` 数组(如果存在)里收集:
   - \`action\` 严格等于 \`skipped\`
   - \`fingerprint\` 非空
   - \`file\` 非空

   忽略 \`fixed\` / \`auto-fixed\` 条目——那些发现可能复现,必须重查。

3. 对每条 skipped 发现,判文件自跳过以来是否变过:
   - 有 \`commit\` 字段时: \`git log --oneline <commit>..HEAD -- <file>\`
   - 无 \`commit\` 时退至时间戳/文本证据,保守处理

   文件变过 → skip 已陈旧,该发现必须重新提起。

4. 对本轮每条发现计算稳定指纹: \`path:line:category\`
   - \`path\` = 仓库相对路径
   - \`line\` = 最佳行号;无行号时取最小稳定锚
   - \`category\` = correctness | security | performance | maintainability | testing | engineering | scope

5. 同时满足才压制:
   - 本轮指纹与历史上某条 \`skipped\` 指纹完全一致
   - 且该发现的文件自 skip 记录后未变更

   输出: \`本轮压制 N 条发现(用户此前 skip 且代码未变)。\`

6. 本轮写 {branch}-reviews.jsonl 记录时,带上每条发现的 action:
   - 用户 skip → \`{ "fingerprint":"path:line:category", "action":"skipped", "file":"path" }\`
   - 评审后手修 → \`action:"fixed"\`
   - 评审 pass 自动修 → \`action:"auto-fixed"\`

只有 \`skipped\` 驱动将来压制。两条发现是否为同一存在歧义时,提起而非压制。`;
}
