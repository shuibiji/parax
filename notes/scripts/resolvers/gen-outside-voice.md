# gen-outside-voice

## Purpose

`scripts/resolvers/gen-outside-voice.ts`：装配规划主审后的外部复核说明。

支持 plan-review 和 plan-eng-review。前者在 PLAN_TEMP 严格读回后使用共享协议的单份外审，Codex 一次，不可用或失败才换一个全新 Claude；配置关闭或 Codex 宿主跳过。只把有效结果交给 Phase 6，和主审结果一起保存，实际来源为 codex-only 或 subagent-only，确认数和分歧数（consensus_confirmed、consensus_disagree）都为零；后者在 Claude 宿主上使用共享协议的单份外审：Codex 一次，不可用或失败才换一个全新 Claude，使用同一份最新 Plan 输入；配置关闭和 Codex 宿主跳过。工程结果通过既有 write 命令记录，绑定准确 Plan 和 phase，findings 取实际展示的问题数，status 没有发现记 clean、有发现记 issues_found（本轮已接受并改掉的也算），确认数和分歧数为零；写入失败按 [Review Log](gen-parax-review-log.md) 的核实规则处理。

两者的实质发现和与主审的分歧都逐条用提问交用户，四个选项：A 采纳（改 Plan）、B 保持现状（不再争论）、C 先调查再决定（调查完回到同一问题）、D 加进 TODOS.md。选 D 时两者做法不同：plan-review 把这条并进 Phase 6 统一提出的 TODO 提案；工程评审当场按 TODO 规则写入这一条，并展示返回的编号和写入结果。主审同意外审意见也不自动采纳，不得自行批准改变计划。plan-review 采纳的改动写入并读回后，重新检查受新内容影响的已完成检查项。有效外审结果和主审没有分歧时，说明两边一致：“No review tension — both reviewers agree.”

## Flow

```text
识别 Skill → 不支持 → 构建失败
plan-review → Codex 宿主或配置关闭 → 跳过外审 → Phase 6 的 outsideVoice=null
            → Claude 宿主且启用 → 严格 PLAN_TEMP → preflight＋pass（Codex 一次；不可用或失败才全新 Claude 一次）
            → 有效结果 → 完整展示发现；和主审没有分歧时说明两边一致 → 逐条用户决定（采纳／保持／调查后再问／加 TODO）→ 采纳的走既有节点写入并读回 → 重查受影响的已完成检查项；选加 TODO 的并入 Phase 6 的 TODO 提案 → Phase 6 事务
            → 都不可用 → 明示原因并继续 → Phase 6 的 outsideVoice=null
plan-eng-review → Codex 宿主 → 不生成这一段
                → Claude 宿主 → 配置关闭 → 整段跳过，不探测、不换 Claude、不写记录
                             → 可用 Codex → 调用一次 → 有结果 → 完整展示
                                                    → 失败或空结果 → 全新 Claude 一次
                             → Codex 不可用 → 全新 Claude 一次
                → 有结果 → 展示分歧；没有分歧时说明两边一致 → 逐条用户决定（同上四项）→ 写注明 Plan 和阶段的工程外审记录，status 按实际发现
                         → 写入失败 → 按 Review Log 核实实际保存情况
                → 都不可用 → 如实说明并继续，不写外部记录
工程评审中用户选加 TODO → 当场按既有 TODO 规则写入这一条 → 按命令实际返回的结果继续
  写入报错 → 按 TODO Policy 用 check 核实实际保存情况，保留错误，暂停依赖这次保存结果的后续步骤
  不能仅凭非零退出说没有写入，也不重复已确认保存的条目
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan Review 有效外审 | 只采用 Codex 或替代 Claude 的一份结果，不写独立 outside-voice 行 | 实际单份来源、findings 和零共识进入 Phase 6；unavailable 只展示 | 单份来源、事务和 null 规则 |
| Plan Review 关闭、Codex 宿主或全部不可用 | 不编造外部意见，继续 Phase 6 | 关闭不探测、不换 Claude；Codex 宿主不生成；全部不可用时说明原因；outsideVoice=null | 两宿主、关闭、失败和 null 分支 |
| 工程评审可用外审 | 只采用 Codex 或替代 Claude 的一份结果 | write；plan、phase、source、findings、status 和零共识；写入失败按 Review Log 核实 | 调用顺序、固定输入和真实账本往返 |
| 工程评审关闭、Codex 宿主或全部不可用 | 不编造外部意见，不写记录 | 关闭跳过；宿主不生成；失败显示真实原因后继续 | 各分支独立断言 |
| 有效外审和主审没有分歧 | 说明两边一致 | 两个分支在处理分歧之后输出 “No review tension — both reviewers agree.” | 两个分支都有这句 |
| 采纳 | 只改用户采纳的内容；Plan Review 写入后重查受影响的已完成检查项 | Plan Review 通过原节点 writer 后 read-revision，再重查受新内容影响的已完成检查项 | 文字约束 |
| 保持现状 | 不改 Plan，不再争论 | 记下用户的决定 | 不重复提出 |
| 先调查 | 补证据后回到同一问题再决定 | 调查结果交用户 | 调查不是批准 |
| Plan Review 选加 TODO | 并进 Phase 6 统一提出的 TODO 提案，不在这一步写 TODOS.md | 推迟的发现进入 Phase 6 的 TODO 提案 | 四个选项里 D 写明并入 Phase 6 的 TODO 提案 |
| 工程评审选加 TODO | 当场写入这一条；不把选项标签算作落盘，也不把错误当作零写入证明 | 交共享 [TODO Policy](gen-todos-policy.md)，展示真实返回；报错后 check 核实并保留诊断，暂停依赖这次保存结果的后续步骤 | 写前失败、写后核实及无法确认，已保存不重复 |
| 单份结果与全部不可用 | 单份结果不算缺失另一份，不伪造共识 | 有效结果共识计数为零；无有效结果展示原因 | 通过共享协议断言 |
| 不支持 Skill | 构建失败 | 抛错 | 直接调用 |

## Dependencies

gen-planning-voice-protocol.ts；parax-plan.ts、parax-review-log.ts 及 [Review Log](gen-parax-review-log.md) 的写入核实规则；消费方 TODO 规则。

## Tests

test/gen-outside-voice.test.ts。无需付费即可证明装配；实际审查意见、用户确认仍须独立模型场景。
