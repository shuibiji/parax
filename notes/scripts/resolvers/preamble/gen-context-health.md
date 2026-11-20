# gen-context-health

`scripts/resolvers/preamble/gen-context-health.ts`

## Purpose

生成 “Context Health (soft directive)” 一节，只在二级前言里：长时间运行的 Skill 会话中，定期写一段 `[PROGRESS]` 小结（做完了什么、下一步、意外情况）；如果排查或修复在原地打转，例如反复做同一项诊断、在同一个文件里来回尝试，或换了几种修法仍然失败，就停下重新评估。之后可以考虑请用户或发起当前任务的会话作决定，也可以考虑用 [/context-save](../../../context-save-doc.md#modes-and-inputs) 保存进度。进度小结绝不能改 Git 状态。构建时简洁模式下不输出这一节（见[前言](../gen-preamble.md#purpose)）。

## Flow

```text
构建时简洁模式 ─▶ 不输出；否则：
长时间运行 Skill
 ─▶ 定期输出 [PROGRESS]：done、next、surprises；不改 Git 状态
诊断或修复是否原地打转？
 ├─ 是 ─▶ STOP，重新评估，可考虑请用户或发起当前任务的会话作决定，也可考虑用 /context-save 保存进度
 └─ 否 ─▶ 继续当前任务
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 长时间运行 | 定期写进度小结 | `genContextHealth`（`:11`） | `test/gen-context-health.test.ts`：进度小结的三项内容 |
| 原地打转 | 停下重新评估，可考虑请用户或发起当前任务的会话作决定，也可考虑用 /context-save 保存进度 | 同上 | `test/gen-context-health.test.ts`：打转时停下，并给出交给别人判断和保存进度两条路 |
| 写进度小结 | 不改 Git 状态 | 同上 | `test/gen-context-health.test.ts`：小结不改 Git 状态 |
| 未原地打转 | 不触发停下重新评估的处理，继续当前任务 | genContextHealth 的条件规则 | 逐句核对生成文本，不宣称模型执行已验证 |
| 构建时简洁模式 | 不输出 | [前言](../gen-preamble.md#purpose) | `test/preamble-assembly.test.ts`：简洁构建没有这一节 |

## Dependencies

无。

## Tests

`test/gen-context-health.test.ts`。
