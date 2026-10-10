# gen-tasks-section

## Purpose

`scripts/resolvers/gen-tasks-section.ts`：生成规划任务暂存、阶段发布和编排聚合规则。

emit 和 publish 支持 plan-review、plan-design-review、plan-eng-review、plan-case-review 四个规划评审阶段；阶段身份在同一校验、文件命名、读取和聚合机制中登记，不增加字段、文件种类或命令。aggregate 无参数供 [Autoplan](../../autoplan-doc.md#tasks-and-pre-gate-verification) 使用，消费需求、适用设计、Case、工程四阶段保留输入；是否运行某阶段由编排合同决定；同一决定交给现有聚合选取，排除本轮不适用阶段的历史任务，不由聚合器重新推断。模型提供封闭语义输入，不手写任务 Markdown 或 JSONL。拒绝与延期发现不变成任务，真实零任务保留明确完成记录。

## Flow

```text
emit → 阶段校验 → 准备语义 JSON → replace-tasks 暂存完整 Plan
     → 失败保留输入；成功保留到完整 Plan 发布
publish → 完整 Plan 已成功 → phase-tasks publish → PDR／Case 主审严格 read／比对展示 → 清理
aggregate → 确定本轮适用阶段并核对保留输入
          → UI yes 包含设计；UI no 必须设计输入=none，设计历史不参与本轮汇总
          → 必跑阶段缺输入 → 停止，不能当作跳过或用旧结果补齐
          → 按需求、适用设计、Case、工程依次重建暂存任务并 publish/read；失败停止
          → 所需阶段全成功 → aggregate-staged 按本轮适用阶段选取 → 调用方核对本轮语义
          → 不一致按编排合同处理；最终 Plan 成功才清输入
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 非法 phase | 构建失败 | 四个封闭阶段检查 | 两入口非法值 |
| 有任务 | 仅语义字段，优先级和工作量受限 | replace-tasks；顺序派生 T1 起编号 | 字段与枚举 |
| 零任务 | 不编造任务 | placeholder；最终 task_count:0 | 空任务规则 |
| 独立发布 | Plan 在先，阶段记录在后 | publish；PDR／Case 主审严格读回比对 | 消费顺序 |
| 编排聚合 | 最终关口前以正式 Plan 为身份、工作稿为源发布并读取适用阶段文件，再聚合 | aggregate-staged 的现有选取使用本轮适用阶段；阶段内保持准确 Plan、最近五次提交、最新产物、优先级／阶段顺序和精确去重 | 真实已运行阶段的零任务结果可替代旧项；未运行不等于零任务完成 |
| 不适用阶段 | 不运行、不参与本轮汇总，也不伪造完成结果 | 消费编排已经确定的适用性；无 UI 的设计历史不入选 | 历史文件保留，不另建聚合器、聚合后删除或失效状态 |
| 必跑未完成 | 停止聚合并说明未完成项 | 缺少本轮输入或发布失败不使用旧结果补齐 | 不将必跑阶段伪装成跳过或零任务 |
| 独立来源聚合 | 不套用其他调用的 Autoplan 阶段判断 | 独立 Case 继续按其来源合同读取历史任务 | 不影响独立调用、原有 Plan 归属和提交窗口 |
| 错误 | 保留输入，不露半个 JSONL | 发布/解析失败停止 | 诊断保留规则 |

## Dependencies

parax-plan.ts、parax-phase-tasks.ts；阶段身份、目录、锁和真实解析由命令负责。Autoplan 以其已有 UI 判断和实际执行阶段提供本轮适用性，选取逻辑消费该条件；不新增模板占位、生成器、任务字段、文件种类、公开命令或持久状态。

## Tests

test/tasks-section.test.ts 直接测三个导出；命令自身测试验证实际写入与选取。定向覆盖无 UI 且有旧设计任务、有 UI 的有效任务、真实零任务、必跑未完成、其他 Plan、提交窗口、去重及顺序，并核对历史文件保留和独立 Case 的来源读取不受影响。
