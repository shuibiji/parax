/**
 * @fileoverview 并行清单审查——注入到 review 的清单审查步。
 * 脚本先确定性选清单(scope + 命中率),再按 diff 大小决定顺序/并行跑选中清单,
 * 合并去重,对抗补漏,最后把本轮清单命中写入 review 台账记录的 checklists 字段。
 */
export function genReviewParallelChecklists(): string {
  return `### 跑本次适用的审查清单——脚本选,不猜

#### 选择(确定性)

#### 规则(LLM 执行,不需脚本)

1. **永远跑**: testing、maintainability
2. **有代码改动跑**: correctness、engineering
3. **命中特定域跑**: security(auth/backend)、performance(backend/frontend)、data-migration(db)
4. **门控跳过**: 某清单历史派发 ≥10 次且零发现 → 跳过(security/data-migration 除外,它们是保险)
5. **范围无法确定 → 全 LOAD**(宁可多跑,不漏)
6. 用户可追加 \`--<name>\` 强开、\`--no-<name>\` 强关、\`--all-checklists\` 全开

读 \`cat ~/.tenet/projects/<slug>/$(git branch --show-current)-reviews.jsonl\` 统计各清单历史命中率,
和上面的规则一起决定本轮的 LOAD/SKIP 表。

#### 跑 LOAD 清单

每个清单文件位于 \`\${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/<name>.md\`
(/implement 写代码时读的也是同一套基准)。diff 规模(\`diffLines\`,来自 diff-scope)
决定怎么跑同一套 LOAD 集:

- **\`baseResolved: false\`** → 本计划的 diff 无法确定(无 tagged commits),
  \`diffLines\` 是不可靠的 \`0\`。选择阶段已全 LOAD(范围不可知),跑并行(按大 diff 处理)。
  警告: "plan diff 无法解析——确认 plan-id 和是否有 tagged commits。"
- **diffLines < 50**(base 已解析) → 顺序跑:逐一 Read 完整清单,逐条对照 diff,引用 file:line。
  不用子代理。
- **diffLines >= 50**(base 已解析) → 并行跑:一条消息中启动所有 LOAD 清单子代理
  (多个 Agent tool 调用,foreground)。

  每个子代理的 prompt:

  "Apply the review checklist below to the diff. Run
  \`git log --grep \\"[<plan-id>]\\" --fixed-strings -p\`
  (THIS PLAN's commits only), then check the diff against every item.
  For each finding output one JSON object per line:
  \`{\\"severity\\":\\"CRITICAL|INFORMATIONAL\\",\\"confidence\\":N,\\"path\\":\\"file\\",\\"line\\":N,\\"category\\":\\"...\\",\\"summary\\":\\"...\\",\\"fix\\":\\"...\\",\\"fingerprint\\":\\"path:line:category\\",\\"checklist\\":\\"<name>\\"}\`
  必填: severity, confidence, path, category, summary, checklist。
  无发现则输出 \`NO FINDINGS\` 且仅此一行。

  CHECKLIST: {清单文件内容}"

  子代理失败/超时 → 记录并继续;结果累加,部分优于全无。

#### 合并发现

1. 解析每个清单的 JSON 行;跳过 \`NO FINDINGS\` 和非 JSON 行。
2. 计算指纹:用 \`fingerprint\` 字段,无则 \`path:line:category\`。
3. 同一指纹出现于 2+ 清单 → 保留最高置信度,标
   **MULTI-CHECKLIST CONFIRMED ({清单名})**,置信度 +1(cap 10)。
4. 套用信心校准门:7+ 展示,5-6 caveat,3-4 附录,1-2 压制。

合并后的发现与其他来源发现一并进入 Fix-First 循环。

#### 对抗补漏(条件触发)

仅在 \`baseResolved\` 为 false(diff 规模未知——小心起见跑一个)或 diffLines > 200
或任一清单产出 CRITICAL 发现时触发。再起一个子代理(foreground):
给它的输入为合并后的发现列表 + diff。
让它找清单遗漏的东西(跨横切关注点、集成边界、失败模式),输出 JSON,
\`"checklist":"adversarial"\`。合并其发现。无发现 → 注明。失败 → 静默跳过。

#### 记录命中率(供下次使用)

合并完成后,为本轮台账记录(写入 {branch}-reviews.jsonl 时)组装 \`checklists\` 对象:
- 每个 LOAD 清单 → \`{ "dispatched": true, "findings": N, "critical": N, "informational": N }\`
- 每个 SKIP 清单 → \`{ "dispatched": false }\`

下次评审的选择步从这些记录推导命中率,不落额外文件。`;
}
