# gen-plan-direction

## Purpose

`scripts/resolvers/gen-plan-direction.ts`：生成范围方向文档与规格复核规则。

输入 BuildContext。仅范围扩展与选择性扩展阶段使用，HOLD_SCOPE 和 SCOPE_REDUCTION 不读写或归档这个产物。JSON 只含确认的语义；目录、日期、分支和固定 Markdown 由命令生成。

## Flow

```text
模式 → 不扩展 → 不操作
     → 扩展 → 列归档候选 → 逐项用户同意才 archive
             → 完整语义 JSON → write → read → 保留准确路径
宿主 → Codex → 规格复核不可用，不写统计
     → Claude → 只读新评审 → 展示问题 → 保持决定的修订／改变范围先问
                → 无问题／同一问题连续两轮／最多三轮 → 写最终 concerns
                → 有有效轮次 → 写统计；无效轮次不写
                → 统计失败 → 保留输入和诊断，说明保存结果未确认，不自动重复追加；不阻断主流程
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 归档 | 只列老于 30 天或分支已合并／删除的候选 | 每个准确路径单独批准后 archive | 文字和命令顺序 |
| 语义输入 | 闭合字段和枚举 | SELECTIVE_EXPANSION 的 platonicIdeal=null | 生成 JSON 交真实输入解析函数 |
| 发布 | 同日同 slug 替换，其他日期留历史 | write 后 read；最终成功才清理 | 路径和命令断言 |
| Claude 规格复核 | 最多三轮；同问题两轮停止 | 保留用户选择，只把未决问题写 concerns | 轮数与用户权限 |
| Codex | 不调用自身或 shell Claude 替代 | 展示 unavailable，不写 metrics | 宿主反例 |
| 统计失败 | best effort，不倒退已成功步骤，也不保证没有新增统计记录 | 保留输入和诊断，说明保存结果未确认，不自动重复追加；不新增统计读取命令 | 写前失败与写后回读失败均不被误报为零写入，主流程继续 |

## Dependencies

parax-plan-direction.ts；parax-spec-review.ts；已有 Agent 与 AskUserQuestion。

## Tests

test/gen-plan-direction.test.ts 与 test/plan-direction.test.ts；模型复核内容需付费场景，不能由 JSON 解析证明。
