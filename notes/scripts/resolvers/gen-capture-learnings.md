# gen-capture-learnings

`scripts/resolvers/gen-capture-learnings.ts`

## Purpose

`{{CAPTURE_LEARNINGS}}` 生成记录经验的说明，预填当前 Skill 名。12 个入口在主模板引用：autoplan、case-review、design-consultation、design-html、design-review、design-shotgun、implement、plan、qa、qa-only、review、ship。另有 4 个入口在 `sections/review-sections.md.tmpl` 引用：plan-case-review、plan-design-review、plan-eng-review、plan-review。

## Flow

```text
依照公共收尾规则，本次有能让以后会话节省至少五分钟的可复用发现？
 ├─ 没有 ─▶ 不记录
 └─ 有 ─▶ 填好这条经验，将整个对象序列化为单行 JSON，经标准输入交给 bun "${PARAX_ROOT}/bin/parax-learning.ts" log
           ├─ 退出 0 ─▶ 报告已保存
           └─ 非 0 ─▶ 报告实际错误，跳过本条可选记录；保留已有结果，继续独立工作
JSON 字段：
  type：pattern、pitfall、preference、architecture、tool、operational、investigation 之一
  key：字母、数字、短横线、下划线；更新同一条经验时沿用原来的 type 和 key，单库按项目保留历史行，检索返回最新一条
  insight：一行描述
  confidence：按实际依据给 1 至 10 的整数分（7.5 会被拒绝）；代码里核实过的 8 至 9，没把握的推断 4 至 5，用户明说的 10
  source：亲自核实用 observed，推断用 inferred，用户明确说过用 user-stated，已有多个模型得出相同结论用 cross-model；后两种的分数不随时间衰减
  skill：已填好，只表示来源，搜索不按它匹配
  files：这条经验涉及的文件；清理经验时会标记已不存在的文件引用；没有相关文件时省略 files 字段
只记真正的发现：不记显而易见的，不记用户已经知道的；判断标准是能让以后的会话节省至少五分钟
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 有值得记的经验 | 按字段规则记一条 | `genCaptureLearnings` | `test/gen-capture-learnings.test.ts`：记录命令、Skill 名已填好、取值规则 |
| 命令退出 0 | 报告已保存 | `parax-learning.ts log` 的实际退出结果 | `test/gen-capture-learnings.test.ts`：实际写入并通过搜索取得记录 |
| 命令非 0 | 报告实际错误，跳过本条可选记录；保留已有结果，继续独立工作 | `genCaptureLearnings` 的失败处理规则 | `test/gen-capture-learnings.test.ts` 验证失败处理散文；并列复用同一 `parax-learning.ts log` 命令的 `test/gen-review-completion-audit.test.ts` 验证错误输出可见、既有经验保留与独立命令继续；`test/skill-e2e-dynamic-generators.test.ts` 验证封闭情境下的模型选择 |
| 显而易见、用户已经知道或达不到五分钟复用门槛 | 不记 | `genCaptureLearnings` 的记录标准 | `test/gen-capture-learnings.test.ts`：记录标准 |

## Dependencies

`bin/parax-learning.ts log` 从标准输入接收单行 JSON，按当前项目的 `project_id` 追加至 `parax.db:parax_learnings`。存储位置与派生字段见[项目经验字段](../../learn-doc.md#location-and-fields)，追加与同身份归并规则见[追加与可见性](../../learn-doc.md#append-visibility-and-confidence)，五分钟筛选规则见[二级前言的经验记录分支](preamble/gen-completion-status.md#branches)，收尾分工见[完成状态流程](preamble/gen-completion-status.md#flow)。

## Tests

`test/gen-capture-learnings.test.ts`；使用入口见 `test/learnings-wiring.test.ts`；关联付费测试见 `test/skill-e2e-dynamic-generators.test.ts`。
