# gen-context-health

`scripts/resolvers/preamble/gen-context-health.ts`

## Purpose

本节属于二级前言，接入条件见[前言](../gen-preamble.md#purpose)。组装方选入本节后，`genContextHealth(skillName)` 返回 “Context Health (soft directive)” 一节。

这段指引供模型在 Skill 会话中使用：长会话定期写一段 `[PROGRESS]` 小结（做完了什么、下一步、意外情况），写小结时不改 Git 状态。如果排查或修复在原地打转，例如反复做同一项诊断、在同一个文件里来回尝试，或换了几种修法仍然失败，就停下重新评估。之后可以考虑请用户或发起当前任务的会话作决定，除 `context-save` 本身外，也可以考虑[保存进度](../../../context-save-doc.md#modes-and-inputs)。生成的指引给出的保存命令是 `/parax-context-save`，不带参数。各宿主的调用写法见[宿主文档](../../host-docs.md#flow)。

## Flow

```text
构建二级前言：genContextHealth(skillName) 按入口名生成 Context Health 一节
 skillName === "context-save"？
  ├─ 是 ─▶ 保留进度小结和交由用户或发起会话作决定的指引，省去保存建议
  └─ 否 ─▶ 在相同指引中加上用 /parax-context-save 保存进度的建议

会话中：模型读到本节后，按以下指引处理
 长会话 ─▶ 定期输出 [PROGRESS]：done、next、surprises；不改 Git 状态
 诊断或修复是否原地打转？
  ├─ 是 ─▶ 停下重新评估，再考虑本节列出的做法
  └─ 否 ─▶ 继续当前任务
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 构建二级前言，`skillName === "context-save"` | 返回同一标题和正文，只省去保存进度的建议 | `genContextHealth(skillName)` | `test/gen-context-health.test.ts`：与其他二级入口去掉保存建议后的全文比较 |
| 构建其余二级入口的前言 | 返回 Context Health 一节，列出请用户或发起会话作决定、用 `/parax-context-save` 保存进度这两种做法 | `genContextHealth(skillName)` | `test/gen-context-health.test.ts`：检查开头标题和两种做法 |
| 长时间运行 | 定期写进度小结 | 会话中的模型 | `test/gen-context-health.test.ts`：检查文字中的长会话条件及小结三项内容 |
| 原地打转 | 停下重新评估，再考虑本节列出的做法 | 会话中的模型 | `test/gen-context-health.test.ts`：检查文字中的停止条件和重新评估要求 |
| 写进度小结 | 不改 Git 状态 | 会话中的模型 | `test/gen-context-health.test.ts`：检查文字中的 Git 状态约束 |
| 未原地打转 | 继续当前任务 | 会话中的模型 | 核对生成文字：停下重评以原地打转为条件 |

## Dependencies

无。

## Tests

- `test/gen-context-health.test.ts`：检查开头标题、两种入口的指引和进度小结的 Git 约束。
- `test/preamble-assembly.test.ts`：检查两个宿主的一级前言均无本节，二级前言按约定顺序包含本节。
- `test/gen-resolvers-index.test.ts`：分别从前言入口传入 `context-save` 和 `review`，检查保存建议是否随入口名变化。
