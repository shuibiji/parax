# gen-tasks-section

## Purpose

`scripts/resolvers/gen-tasks-section.ts`：生成规划任务暂存、阶段发布和编排聚合规则。

emit 和 publish 仅支持三个规划评审阶段；aggregate 无参数供 Autoplan 使用。模型提供封闭语义输入，不手写任务 Markdown 或 JSONL。拒绝与延期发现不变成任务，真实零任务保留明确完成记录。

## Flow

```text
emit → 阶段校验 → 准备语义 JSON → replace-tasks 暂存完整 Plan
     → 失败保留输入；成功保留到完整 Plan 发布
publish → 完整 Plan 已成功 → phase-tasks publish → PDR 额外 read／比对展示 → 清理
aggregate → 按各阶段保留输入重建暂存任务并 publish
          → UI yes 加设计阶段；UI no 必须设计输入=none
          → 所需阶段全成功 → aggregate-staged → 最终 Plan 成功才清输入
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 非法 phase | 构建失败 | 三个封闭阶段检查 | 两入口非法值 |
| 有任务 | 仅语义字段，优先级和工作量受限 | replace-tasks；顺序派生 T1 起编号 | 字段与枚举 |
| 零任务 | 不编造任务 | placeholder；最终 task_count:0 | 空任务规则 |
| 发布 | Plan 在先，阶段记录在后 | publish；PDR 严格读回比对 | 消费顺序 |
| 聚合 | 生产解析器选正确版本并去重排序 | aggregate-staged；零任务清该阶段旧项 | 聚合边界 |
| 错误 | 保留输入，不露半个 JSONL | 发布/解析失败停止 | 诊断保留规则 |

## Dependencies

parax-plan.ts、parax-phase-tasks.ts；阶段身份、目录、锁和真实解析由命令负责。

## Tests

test/tasks-section.test.ts 已直接测三个导出；命令自身测试验证实际写入。
