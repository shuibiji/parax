# gen-outside-voice

## Purpose

`scripts/resolvers/gen-outside-voice.ts`：装配规划主审后的外部复核说明。

支持 plan-review 和 plan-eng-review。前者在 PLAN_TEMP 严格读回后使用同证据 runner，所有实质发现逐条交用户决定，只把有效结果交给 Phase 6 事务；后者使用共享规划协议、呈现意见并通过既有账本命令记录。两者不得自行批准改变计划。

## Flow

```text
识别 Skill → 不支持 → 构建失败
plan-review → 严格 PLAN_TEMP → preflight＋同证据 pass → 展示有效发现 → 用户决定
            → 接受后走既有节点写入并读回 → Phase 6 事务；无有效输出 → outsideVoice=null
plan-eng-review → preflight＋宿主 pass → 展示分歧 → 用户决定 → 账本记录
                 → 处于 Autoplan → 交编排方写账本
任一复核缺失 → 明示降级，不虚构双声共识
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan Review | 不写独立 outside-voice 行 | 有效结果进入 Phase 6；unavailable 只展示 | 事务和 null 规则 |
| 工程评审 | 一条真实账本记录 | write；Autoplan 内跳过单独记录 | 账本命令与跳过规则 |
| 接受发现 | 只改用户接受的内容 | Plan Review 通过原节点 writer 后 read-revision | 文字约束 |
| 延期 | 不把选项标签算作落盘 | 交共享 TODO 规则，展示真实返回 | 文字约束 |
| 缺失复核 | 降级，不伪造共识 | 单声计数零；无有效结果展示错误 | 通过共享协议断言 |
| 不支持 Skill | 构建失败 | 抛错 | 直接调用 |

## Dependencies

gen-planning-voice-protocol.ts；parax-plan-review-voices.ts、parax-plan.ts、parax-review-log.ts 和消费方 TODO 规则。

## Tests

test/gen-outside-voice.test.ts。无需付费即可证明装配；实际审查意见、用户确认仍须独立模型场景。
