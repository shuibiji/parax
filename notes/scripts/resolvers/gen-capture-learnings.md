# gen-capture-learnings

`scripts/resolvers/gen-capture-learnings.ts`

## Purpose

`{{CAPTURE_LEARNINGS}}`，由 16 个 Skill 在结束前使用（autoplan、case-review、design-consultation、design-html、design-review、design-shotgun、implement、plan、plan-case-review、plan-design-review、plan-eng-review、plan-review、qa、qa-only、review、ship）：本次会话有真正的新发现、以后还用得上，就记一条。生成时把当前 Skill 名填进记录的 `skill` 字段。

## Flow

```text
本次有值得长期复用的新发现？
 ├─ 没有 ─▶ 不记录
 └─ 有 ─▶ printf '%s' '<JSON>' | bun "${PARAX_ROOT}/bin/parax-learning.ts" log
           ├─ 退出 0 ─▶ 报告已保存
           └─ 非 0 ─▶ 报告实际错误，跳过本条可选记录；保留已有结果，继续独立工作
JSON 字段：
  type：pattern、pitfall、preference、architecture、tool、operational、investigation 之一
  key：字母、数字、短横线、下划线；同一个 key 加 type 会替换旧记录，想更新旧经验就复用 key
  insight：一行描述
  confidence：1-10 的整数（7.5 会被拒绝）；代码里核实过的 8-9，没把握的推断 4-5，用户明说的 10
  source：observed、inferred、user-stated、cross-model 之一；后两种不会随时间衰减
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

`bin/parax-learning.ts log`（type 和 source 的取值和这里一致）。

## Tests

`test/gen-capture-learnings.test.ts`；接线另见 `test/learnings-wiring.test.ts`。
