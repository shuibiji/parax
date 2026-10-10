# gen-review-dashboard

## Purpose

`scripts/resolvers/gen-review-dashboard.ts`：生成评审状态展示和发布准入规则。

输入 Skill 名。四种规划评审（plan-review、plan-design-review、plan-eng-review、plan-case-review）调用 render-report，原样展示一次严格读取生成的 Dashboard。规划 Outside Voice 行合并当前准确 Plan 的 plan-review 和 plan-eng-review 外部记录，统计次数并展示七天内最新一条的来源、findings 和共识数；工程单份外审的两个共识数固定为零。其他调用方读取账本，先按计划或分支归属筛选，再取七天内最新行。独立设计检查不进入准入判断。Case 主审在规划表中按同一机制显示真实次数、状态、发现和未决，不进入通用的 Ship 准入判断；不新增评分、模式或准入规则；Case 外部意见不并入规划 Outside Voice 行。规划状态表里的独立 Plan Design Review 显示分数、未决数和决定数；Autoplan 设计评审只显示实际状态和来源，不编造评分。

## Flow

```text
规划评审 → render-report → 成功 → 原样展示 dashboard 并保留 reportPath；失败 → 停止
          → Outside Voice：当前 Plan 的需求／工程外审 → 七天内最新一条和总次数
          → 独立设计记录显示分数、未决数、决定数；Autoplan 设计记录显示状态和来源
          → Case 主审显示本阶段结果；其外部意见不进入规划 Outside Voice 汇总
其他 → 严格 read → 缺失家族 → 空历史；坏数据 → 停止
     → 计划行匹配当前 Plan；无 Plan 的分支行只属当前分支 → 七天内最新行
     → 按准确 Plan 读取独立 CASE：文件及引用都无 → 缺席；文件存在 → 校验；错引用／缺目标／坏格式 → 不放行
     → 查看实际 review、HEAD 和 CASE 校验结果 → CLEARED／NOT CLEARED
     → 已显示记录 commit 变化 → 显示落后提交数；未变 → 不提示
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 规划评审 | 同一快照生成两种展示 | render-report；不得重新算数 | 四种消费方断言 |
| 设计记录来源 | 两种记录按真实字段展示，不改写 TypeScript 输出 | 独立记录有评分；Autoplan 只有状态和来源 | 两种记录形状的文字断言和真实 CLI 读写 |
| 空历史或坏数据 | 分别处理 | 空数组可用，非零停止 | 两路径断言 |
| 规划 Outside Voice | 同一 Plan 的需求评审和工程评审外部记录合并显示 | 只取 plan-review / plan-eng-review，排除 Case 外审、其他 Plan、过期和分支审计记录 | 真实写入与 render-report 验证既有范围不扩大 |
| 通用 Outside Voice | 可绑定 Plan，也可不绑定 | 排除别的 Plan；无 Plan 时排除所有绑定行 | 原有归属规则反例 |
| 其他记录归属 | 计划行不混入 standalone 或别的计划 | design-review 根据有无当前计划筛；其余分支类只用本分支 | 规则断言 |
| CASE 来源 | 引用 [Case Artifact](../../plan-case-review-doc.md#case-artifact-and-publication) 的准确 Plan 归属及独立位置，不消费 caseReport | 读取真实 CASE 并校验结构、批准图关联；错误不当作缺席 | 无 CASE、坏引用、缺文件和实际内容变化 |
| 准入 | 设计或 Case 主审证据不授权 Ship | review clean、七天内、HEAD 相同；有 CASE 则每项 implemented/asserted | 准入规则 |
| 缺失 CASE 记录或过期 | 不放行 | 列明原因；独立 review 不授予计划准入 | 边界断言 |

## Dependencies

parax-review-log.ts read/render-report；parax-plan.ts read-published；独立 CASE 的消费与既有校验；HEAD trailer 和 git rev-list。

## Tests

test/gen-review-dashboard.test.ts；render-report 的命令测试验证实际筛选和字节，不与模型文字测试混算。
