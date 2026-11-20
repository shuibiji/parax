# gen-capture-learnings

`scripts/resolvers/gen-capture-learnings.ts`

## Purpose

`{{CAPTURE_LEARNINGS}}` 生成收尾时记录项目经验的说明，预填当前 Skill 名。15 个入口使用这段说明：autoplan、design-consultation、design-html、design-review、design-shotgun、implement、plan、plan-case-review、plan-eng-review、qa、qa-only、review、ship 在主模板中引用；plan-design-review 和 plan-review 在各自的 `sections/review-sections.md.tmpl` 中引用。独立的 [case-review](../../case-review-doc.md#contract-relations) 也约定复用这套规则，接入由该入口负责，未计入这 15 个。

## Flow

```text
本次有值得长期复用的新发现？
 ├─ 没有 ─▶ 不记录
 └─ 有 ─▶ 填好这条经验，将整个对象序列化为单行 JSON，经标准输入交给 bun "${PARAX_ROOT}/bin/parax-learning.ts" log
           ├─ 退出 0 ─▶ 报告已保存
           └─ 非 0 ─▶ 报告实际错误，跳过本条可选记录；保留已有结果，继续独立工作
JSON 字段：
  type：pattern、pitfall、preference、architecture、tool、operational、investigation 之一
  key：字母、数字、短横线、下划线；更新同一条经验时沿用原来的 type 和 key
  insight：一行描述
  confidence：按实际依据给 1–10 的整数分（7.5 会被拒绝）；代码里核实过的 8–9，没把握的推断 4–5，用户明说的 10
  source：亲自核实用 observed，推断用 inferred，用户明确说过用 user-stated，已有多个模型得出相同结论用 cross-model；后两种的分数不随时间衰减
  skill：已填好，只表示来源，搜索不按它匹配
  files：这条经验涉及的文件；/learn 清理时检查这些文件是否还在；没有相关文件时省略 files 字段
只记真正的发现：不记显而易见的，不记用户已经知道的；判断标准是以后的会话知道了能省时间
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 有值得记的经验 | 按字段规则记一条 | `genCaptureLearnings`（`:13`） | `test/gen-capture-learnings.test.ts`：记录命令、Skill 名已填好、取值规则 |
| 命令退出 0 | 报告已保存 | `parax-learning.ts log` 的实际退出结果 | `test/gen-capture-learnings.test.ts`：实际写入并通过搜索取得记录 |
| 命令非 0 | 报告实际错误，跳过本条可选记录；保留已有结果，继续独立工作 | `genCaptureLearnings` 的失败处理规则 | `test/gen-capture-learnings.test.ts`：失败处理散文；直接调用方 `test/gen-review-completion-audit.test.ts`：错误可见、已有经验保留、独立命令继续 |
| 不是真正的新发现（显而易见、用户已经知道、以后省不了时间） | 不记 | `genCaptureLearnings`（`:13`）的记录标准 | `test/gen-capture-learnings.test.ts`：记录标准 |

## Dependencies

`bin/parax-learning.ts log` 将记录追加到 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/learnings.jsonl`。它填写 `ts`，按 `source` 设置 `trusted`：只有 `user-stated` 为 `true`。同一项目里，重复写入相同的 `type` 和 `key` 会留下历史行，`search` 只返回最新一条。

## Tests

`test/gen-capture-learnings.test.ts`；接线另见 `test/learnings-wiring.test.ts`。
