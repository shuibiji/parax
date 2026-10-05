# gen-context-health

`scripts/resolvers/preamble/gen-context-health.ts`

## Purpose

生成 “Context Health (soft directive)” 一节，只在二级前言里：长时间运行的 Skill 会话中，定期写一段 `[PROGRESS]` 小结（做完了什么、下一步、意外情况）；在同一个诊断、同一个文件或一连串失败的修法上打转时，停下重新评估，考虑上报；进度小结绝不能改 Git 状态。

## Flow

```text
长时间运行 Skill
 ─▶ 定期输出 [PROGRESS]：done、next、surprises；不改 Git 状态
诊断或修复是否原地打转？
 ├─ 是 ─▶ STOP，重新评估，考虑上报
 └─ 否 ─▶ 继续当前任务
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 长时间运行 | 定期写进度小结 | `genContextHealth`（`:11`） | `test/gen-context-health.test.ts`：进度小结的三项内容 |
| 原地打转 | 停下重新评估，考虑上报 | 同上 | `test/gen-context-health.test.ts`：打转时停下 |
| 写进度小结 | 不改 Git 状态 | 同上 | `test/gen-context-health.test.ts`：小结不改 Git 状态 |
| 未原地打转 | 不触发停机分支，继续当前任务 | genContextHealth 的条件规则 | 逐句核对生成文本，不宣称模型执行已验证 |

## Dependencies

无。

## Tests

`test/gen-context-health.test.ts`。
