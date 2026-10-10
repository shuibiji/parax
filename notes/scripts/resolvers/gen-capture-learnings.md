# gen-capture-learnings

`scripts/resolvers/gen-capture-learnings.ts`

## Purpose

`{{CAPTURE_LEARNINGS}}`，由 17 个 Skill 在结束前使用（autoplan、case-review、codegraph、design-consultation、design-html、design-review、design-shotgun、implement、plan、plan-case-review、plan-design-review、plan-eng-review、plan-review、qa、qa-only、review、ship）：本次会话发现了长期有用、不泛泛的经验，就记一条。生成时把当前 Skill 名填进记录的 `skill` 字段。

## Flow

```text
printf '<JSON>' | bun ${PARAX_ROOT}/bin/parax-learning.ts log
 ├─ 退出 0 ─▶ 才能说记下了
 └─ 非 0 ─▶ 没有写入任何记录：报告具体的校验或台账错误并停下，不说已保存
JSON 字段：
  type：pattern、pitfall、preference、architecture、tool、operational、investigation 之一
  key：小写字母、数字、短横线、下划线；同一个 key 加 type 会替换旧记录，想更新旧经验就复用 key
  insight：一行描述
  confidence：1-10 的整数（7.5 会被拒绝）；代码里核实过的 8-9，没把握的推断 4-5，用户明说的 10
  source：observed、inferred、user-stated、cross-model 之一；后两种不会随时间衰减
  skill：已填好，只表示来源，搜索不按它匹配
  files：这条经验涉及的文件；/learn 清理时检查这些文件是否还在，没有就省略
门槛：以后的会话知道了能省 5 分钟以上才记，否则就是凑数
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 有值得记的经验 | 按字段规则记一条 | `genCaptureLearnings`（`:13`） | `test/gen-capture-learnings.test.ts`：记录命令、Skill 名已填好、取值规则 |
| 命令非 0 | 报告错误并停下，不说已保存 | 同上 | `test/gen-capture-learnings.test.ts`：失败时停下 |
| 达不到门槛 | 不记 | 同上 | `test/gen-capture-learnings.test.ts`：5 分钟门槛 |

## Dependencies

`bin/parax-learning.ts log`（type 和 source 的取值和这里一致）。

## Tests

`test/gen-capture-learnings.test.ts`；接线另见 `test/learnings-wiring.test.ts`。
