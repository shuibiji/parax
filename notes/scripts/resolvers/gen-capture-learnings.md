# gen-capture-learnings

`scripts/resolvers/gen-capture-learnings.ts`

## Purpose

`{{CAPTURE_LEARNINGS}}`，由 17 个 Skill 在结束前使用（autoplan、case-review、codegraph、design-consultation、design-html、design-review、design-shotgun、implement、plan、plan-case-review、plan-design-review、plan-eng-review、plan-review、qa、qa-only、review、ship）：本次会话发现了长期有用、不泛泛的经验，就记一条。生成时把当前 Skill 名填进记录的 `skill` 字段。

## Flow

```text
printf '<JSON>' | bun ${PARAX_ROOT}/bin/parax-learning.ts log
 ├─ 退出 0 ─▶ 使用真实返回说明保存成功
 └─ 非 0 ─▶ 保留输入和实际错误，停止后续依赖步骤；保存结果未确认，不自动重复写入
            → 沿已有经验读取接口核实同一 type、key 和内容
               ├─ 能确认实际结果 → 如实说明已保存或未保存，仍报告原错误
               └─ 无法读取或无法确认 → 保持未确认，不断言零写入或已回滚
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
| 命令非 0 | 保留输入和诊断，停止依赖步骤；不能仅凭退出码判断没有写入 | 已有经验读取接口核实相同 type、key 和内容，不自动重复 log | 写前拒绝、写后收尾失败、读回确认及无法确认分别核对 |
| 失败后核实结果 | 能确认就如实说明；不能确认就保留未确认 | 不新增读取命令或存储状态 | 不把部分搜索结果当作未写入证明，不宣称自动回滚 |
| 达不到门槛 | 不记 | 同上 | `test/gen-capture-learnings.test.ts`：5 分钟门槛 |

## Dependencies

`bin/parax-learning.ts log`（type 和 source 的取值和这里一致）。

## Tests

`test/gen-capture-learnings.test.ts`；接线另见 `test/learnings-wiring.test.ts`。
