# gen-outside-voice

## Purpose

`scripts/resolvers/gen-outside-voice.ts`：装配规划主审后的外部复核说明。

支持 plan-review 和 plan-eng-review。前者在 PLAN_TEMP 严格读回后使用同证据 runner，所有实质发现逐条交用户决定，只把有效结果交给 Phase 6 事务；后者在 Claude 宿主上使用共享协议的单份外审：Codex 一次，不可用或失败才换一个全新 Claude，使用同一份最新 Plan 输入；配置关闭和 Codex 宿主跳过。工程结果通过既有 write 命令记录，绑定准确 Plan 和 phase，findings 取实际展示的问题数，两个共识数为零。两者不得自行批准改变计划。

## Flow

```text
识别 Skill → 不支持 → 构建失败
plan-review → 严格 PLAN_TEMP → preflight＋同证据 pass → 展示有效发现 → 用户决定
            → 接受后走既有节点写入并读回 → Phase 6 事务；无有效输出 → outsideVoice=null
plan-eng-review → Codex 宿主 → 不生成这一段
                → Claude 宿主 → 配置关闭 → 整段跳过，不探测、不换 Claude、不写记录
                             → 可用 Codex → 调用一次 → 有结果 → 完整展示
                                                    → 失败或空结果 → 全新 Claude 一次
                             → Codex 不可用 → 全新 Claude 一次
                → 有结果 → 展示分歧 → 用户决定 → 写 Plan 绑定的工程外部记录
                         → 处于 Autoplan → 交编排方写账本
                → 都不可用 → 如实说明并继续，不写外部记录
Plan Review 任一复核缺失 → 明示降级，不虚构双声共识
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan Review | 不写独立 outside-voice 行 | 有效结果进入 Phase 6；unavailable 只展示 | 事务和 null 规则 |
| 工程评审可用外审 | 只采用 Codex 或替代 Claude 的一份结果 | write；plan、phase、source、findings 和零共识；Autoplan 内跳过单独记录 | 调用顺序、固定输入和真实账本往返 |
| 工程评审关闭、Codex 宿主或全部不可用 | 不编造外部意见，不写记录 | 关闭跳过；宿主不生成；失败显示真实原因后继续 | 各分支独立断言 |
| 接受发现 | 只改用户接受的内容 | Plan Review 通过原节点 writer 后 read-revision | 文字约束 |
| 延期 | 不把选项标签算作落盘 | 交共享 TODO 规则，展示真实返回 | 文字约束 |
| 缺失复核 | 降级，不伪造共识 | 单声计数零；无有效结果展示错误 | 通过共享协议断言 |
| 不支持 Skill | 构建失败 | 抛错 | 直接调用 |

## Dependencies

gen-planning-voice-protocol.ts；parax-plan-review-voices.ts、parax-plan.ts、parax-review-log.ts 和消费方 TODO 规则。

## Tests

test/gen-outside-voice.test.ts。无需付费即可证明装配；实际审查意见、用户确认仍须独立模型场景。
