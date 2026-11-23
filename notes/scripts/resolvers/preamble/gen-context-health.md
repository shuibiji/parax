# gen-context-health

`scripts/resolvers/preamble/gen-context-health.ts`

## Purpose

本节属于二级前言，接入条件见[前言](../gen-preamble.md#purpose)。组装方选入本节后，`genContextHealth` 在简洁模式下返回空字符串，其他模式下返回 “Context Health (soft directive)” 一节。

这段指引供模型在 Skill 会话中使用：长会话定期写一段 `[PROGRESS]` 小结（做完了什么、下一步、意外情况），写小结时不改 Git 状态。如果排查或修复在原地打转，例如反复做同一项诊断、在同一个文件里来回尝试，或换了几种修法仍然失败，就停下重新评估。之后可以考虑请用户或发起当前任务的会话作决定，也可以考虑[保存进度](../../../context-save-doc.md#modes-and-inputs)。生成的指引给出的保存命令是 `/parax-context-save`，不带参数。

## Flow

```text
构建时：前言组装方选入本节后，调用 genContextHealth
 ├─ 简洁模式 ─▶ 返回空字符串
 └─ 其他模式 ─▶ 返回 Context Health 一节

会话中：模型读到本节后，按以下指引处理
 长会话 ─▶ 定期输出 [PROGRESS]：done、next、surprises；不改 Git 状态
 诊断或修复是否原地打转？
  ├─ 是 ─▶ 停下重新评估，可考虑请用户或发起当前任务的会话作决定，也可考虑保存进度
  └─ 否 ─▶ 继续当前任务
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 前言选入本节，简洁模式 | 返回空字符串 | `genContextHealth` | `test/preamble-assembly.test.ts`：检查简洁构建没有这一节 |
| 前言选入本节，其他模式 | 返回 Context Health 一节 | `genContextHealth` | 核对返回文本的标题和下列指引 |
| 长时间运行 | 定期写进度小结 | 会话中的模型 | `test/gen-context-health.test.ts`：检查文字中的长会话条件及小结三项内容 |
| 原地打转 | 停下重新评估，可考虑请用户或发起当前任务的会话作决定，也可考虑保存进度 | 会话中的模型 | `test/gen-context-health.test.ts`：检查文字中的停止条件及两种可选做法 |
| 写进度小结 | 不改 Git 状态 | 会话中的模型 | `test/gen-context-health.test.ts`：检查文字中的 Git 状态约束 |
| 未原地打转 | 继续当前任务 | 会话中的模型 | 核对生成文字：停下重评以原地打转为条件 |

## Dependencies

无。

## Tests

`test/gen-context-health.test.ts`。
