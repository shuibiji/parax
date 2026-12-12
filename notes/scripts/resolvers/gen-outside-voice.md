# gen-outside-voice

外审使用工作稿的准确文件路径，正式引用只供 [Plan 接口](../../plan-doc.md#formal-plan) 读取。

## Purpose

`scripts/resolvers/gen-outside-voice.ts`：装配规划主审后的外部复核说明。

支持 plan-review 和 plan-eng-review。前者在 PLAN_TEMP 严格读回后，按 [Planning Voice Protocol 的 Flow](gen-planning-voice-protocol.md#flow) 调用 preflight 和 pass；Codex 宿主不生成这一段。只把有效结果交给 Phase 6，和主审结果一起保存，实际来源为 codex-only 或 subagent-only，确认数和分歧数（consensus_confirmed、consensus_disagree）都为零；后者在 Claude 宿主上完成主审后调用同一协议，输入最新严格读回的 Plan；Codex 宿主不生成这一段。工程结果通过 write 命令记录，绑定准确 Plan 和 phase，findings 取实际展示的问题数，status 没有发现记 clean、有发现记 issues_found（本轮已接受并改掉的也算），确认数和分歧数为零；写入成功时使用返回的回执，写入失败时报告实际诊断、说明本轮外审的登记结果尚未确认并继续主审后续输出。

两者都完整展示外审的实质发现和与主审的分歧。用户已作决定的事项，展示时说明原决定；只有新依据足以影响原判断，才就同一事项再问。对需要用户决定的事项逐条提问，四个选项：A 采纳（改 Plan）、B 保持现状（不再争论）、C 先调查再决定（调查完回到同一问题）、D 加进 TODOS.md。选 D 时两者做法不同：plan-review 把这条并进 Phase 6 统一提出的 TODO 提案；工程评审在普通会话中当场按 [TODO Policy](gen-todos-policy.md#flow) 写入这一条并展示返回的编号、状态和写入结果，在宿主 Plan Mode 禁止写入根目录 `TODOS.md` 时保留已批准项待退出后写入并说明待写状态。主审同意外审意见也不自动采纳，不得自行批准改变计划。plan-review 就分歧提问时，在同一题里列出双方的主张和依据，推荐 A 或 B，并用一句话说明哪一方的依据更有说服力；工程评审先展示分歧，再就需要用户决定的事项逐项提问。如有会改变判断的背景，一并说明。plan-review 每次写入 Plan 后都运行 `bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP"` 读回最新快照，按 Phase 4 既有规则重查受影响的检查项，补查先前跳过、现在适用的项，并把最新快照带入 Phase 6。有效外审结果和主审没有分歧时，说明两边一致：`No review tension — both reviewers agree.`

## Flow

```text
识别 Skill → 不支持 → 构建失败
plan-review → Codex 宿主 → 不生成这一段；Phase 6 的 outsideVoice=null
            → Claude 宿主 → 严格 PLAN_TEMP → 按 Planning Voice Protocol 的 Flow 调用 preflight＋pass
            → 有效结果 → 完整展示发现；已决定且无影响判断的新依据时说明原决定，没有分歧时说明两边一致 → 对需要决定的事项逐条提问（采纳／保持／调查后再问／加 TODO），分歧题中列出双方依据，推荐 A 或 B 并说明理由 → 采纳的用对应节点写入并读回 → 按最新快照重查受影响项、补查新适用项；选加 TODO 的并入 Phase 6 的 TODO 提案 → Phase 6 事务
            → 配置关闭或无有效结果 → 按共享协议返回 → Phase 6 的 outsideVoice=null
plan-eng-review → Codex 宿主 → 不生成这一段
                → Claude 宿主 → 最新严格 Plan → 按 Planning Voice Protocol 的 Flow 调用 preflight＋pass
                → 有结果 → 完整展示外审答案；有分歧时对照双方依据，没有分歧时说明两边一致 → 已决定且无影响判断的新依据时说明原决定，其余需要决定的事项逐条提问（同上四项）→ 写注明 Plan 和阶段的工程外审记录，status 按实际发现
                         → 写入成功 → 使用回执继续主审后续输出
                         → 写入失败 → 报告实际诊断，说明本轮外审的登记结果尚未确认，继续主审后续输出
                → 配置关闭或无有效结果 → 按共享协议返回，不写外部记录
工程评审中用户选加 TODO → 普通会话当场按 TODO Policy 写入这一条，报告返回的编号、状态和写入结果；宿主 Plan Mode 禁写根目录 TODOS.md 时保留批准待退出后写入并说明待写状态
  当场写入报错 → 按 TODO Policy 的 Flow 处理并报告实际错误
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan Review 有效外审 | 只采用 Codex 或替代 Claude 的一份结果，不写独立 outside-voice 行 | 完整展示发现，已有决定且无影响判断的新依据时不再提问；对需要决定的分歧，在同一题里给出双方主张、依据及相关背景，推荐 A 或 B 并用一句话说明理由；实际单份来源、findings 和零共识进入 Phase 6；unavailable 只展示 | 单份来源、事务和 null 规则 |
| Plan Review 关闭、Codex 宿主或全部不可用 | 不编造外部意见，继续 Phase 6 | 关闭或无有效结果时按共享协议返回；Codex 宿主不生成；outsideVoice=null | 两宿主、关闭、失败和 null 分支 |
| 工程评审可用外审 | 只采用 Codex 或替代 Claude 的一份结果 | write；plan、phase、source、findings、status 和零共识；成功使用回执，失败报告实际诊断并说明本轮外审的登记结果尚未确认，继续主审后续输出 | 调用顺序、固定输入和真实记录往返 |
| 工程评审关闭、Codex 宿主或全部不可用 | 不编造外部意见，不写记录 | 关闭或无有效结果时按共享协议返回；Codex 宿主不生成 | 各分支独立断言 |
| 有效外审和主审没有分歧 | 说明两边一致 | 两个分支在处理分歧之后输出 `No review tension — both reviewers agree.` | 两个分支都有这句 |
| 采纳 | 只改用户采纳的内容 | Plan Review 通过对应 writer 写入后运行完整路径 `read-revision`，按最新快照重查受影响项、补查新适用项，沿用 Phase 4 的检查深度 | 写后回读、补查与重查范围 |
| 保持现状 | 不改 Plan，不再争论 | 记下并沿用用户的决定 | 外审以相同依据重提时照常展示，不再提问 |
| 先调查 | 补证据后回到同一问题再决定 | 调查结果交用户 | 调查结果交用户决定 |
| Plan Review 选加 TODO | 并进 Phase 6 统一提出的 TODO 提案，不在这一步写 TODOS.md | 推迟的发现进入 Phase 6 的 TODO 提案 | 四个选项里 D 写明并入 Phase 6 的 TODO 提案 |
| 工程评审选加 TODO | 普通会话当场写入，宿主 Plan Mode 禁写根目录时保留批准待退出后写入 | 交共享 [TODO Policy 的 Flow](gen-todos-policy.md#flow)，当场写入时展示返回的编号、状态和写入结果，报错也交该流程处理 | 双时机交接及实际结果消费 |
| 单份结果与全部不可用 | 单份结果不算缺失另一份，不伪造共识 | 有效结果共识计数为零；无有效结果展示原因 | 通过共享协议断言 |
| 不支持 Skill | 构建失败 | 抛错 | 直接调用 |

## Dependencies

gen-planning-voice-protocol.ts 的单份外审调用见 [Planning Voice Protocol 的 Flow](gen-planning-voice-protocol.md#flow)；`bin/parax-plan.ts`、`bin/parax-review-log.ts`；消费方调用 [TODO Policy 的 Flow](gen-todos-policy.md#flow)。

## Tests

`test/gen-outside-voice.test.ts`；关联付费测试见 `test/skill-e2e-dynamic-generators.test.ts`、`test/skill-e2e-planning-voice-phases.test.ts`、`test/skill-e2e-plan-review-interruption-recovery.test.ts`。
