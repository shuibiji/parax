/**
 * @fileoverview 外部第二意见——注入到 plan/plan-review/arch-review。
 * 主审外找独立 AI 挑一遍:codex 优先,不可用退至 Claude 子代理。单声、轻量。
 * 双声并行 + 共识对比是 autoplan 的重型形态,单独跑不走那条路。
 * @param skillName 注入目标 skill;评审(plan-review/arch-review)写台账,plan 不写。
 */
export function genOutsideVoice(skillName: string): string {
  const isReview = skillName === "plan-review" || skillName === "arch-review";
  const persist = isReview
    ? `

**台账记录。** 挑战完成后落一条机器记录:
echo '{"type":"outside-voice","status":"clean|issues_found","source":"codex|claude|unavailable","phase":"${skillName}","commit":"<short-sha>"}' >> ~/.parax/projects/<slug>/$(git branch --show-current)-reviews.jsonl
\`status\` = 第二意见没有未解决发现则 clean,否则 issues_found。
(经 autoplan 跑时不走此段——autoplan 自己管双声和台账。)`
    : "";

  return `## 第二意见 — 独立挑战

评审段完成后,用一个独立上下文跑一次挑战。第二双眼睛扫全盘,不是重跑评审段。
不可用时不停,继续往下。

**选哪个声(只跑一个):**
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts probe\` → exit 0 = Codex 可用。
- Codex 可用 → 跑 Codex:
  \`<prompt> | bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run review\`
  (Bash timeout 300000)。原文贴在 \`CODEX SAYS:\` 下。\`source = "codex"\`。
- Codex 不可用(probe exit != 0 / 报错 / 超时) → 退至一个 Claude 子代理
  (Agent tool, foreground, fresh context),同一段 prompt。
  结果贴在 \`OUTSIDE VOICE (Claude subagent):\` 下。\`source = "claude"\`。
- 两个都不可用 → "第二意见不可用,继续。" \`source = "unavailable"\`。

挑战 prompt:找评审漏掉的东西——挺过评审的隐含假设、过度复杂度、当作理所当然的可行性风险、
遗漏的依赖、甚至该不该做这件事。直接、简短、不恭维。

**用户裁决。** 第二意见发现是资讯性的,每条须用户确认后才生效。
凡与主审有分歧的点,用 AskUserQuestion 抛出(附你的推荐 + 理由):
- A) 接受第二意见(应用修改)
- B) 维持当前做法
- C) 深入调查

两个上下文一致是正面信号,不表示可自动应用。用户决定。
无分歧 → "无分歧——第二意见与主审一致。"${persist}`;
}
