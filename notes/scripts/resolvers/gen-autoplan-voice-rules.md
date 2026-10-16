# gen-autoplan-voice-rules

## Purpose

`scripts/resolvers/gen-autoplan-voice-rules.ts`：生成 Autoplan 分类、复核和汇总片段。

输入 BuildContext 和必填 fragment。setup、plan-review、eng-review 通过共享规划复核协议装配；其余片段从当前宿主的封闭表选取。缺省宿主为 Claude；Codex 生成单宿主降级内容，不把同模型的另一个实例算成外部模型。

## Flow

```text
检查 fragment → 缺失 → 拒绝
              → setup／plan-review／eng-review → 共享协议＋本阶段规则
              → 其他名字 → 当前宿主片段表 → 自有名字 → 返回文本
                                        → 未知或原型链名字 → 拒绝
Claude → 主审＋盲审与带上下文复核；Codex → 单宿主＋明确降级
阶段 → 需求 → 适用设计 → Case → 工程；需求／工程外部复核在主体检查前
Case → 实际用例准备、保存检查及反证 → 原有 Case 双路复核 → 完整行为主审
最终决定 → mechanical 自动；taste 最终呈现；user challenge 与争议前提保留用户方向并交唯一最终业务关口
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 缺失或未知片段 | 失败 | 抛错，禁止原型链取值 | 空、未知、constructor、__proto__ |
| 三个规划片段 | 复用共享协议 | 调用 preflight 或 pass | 两宿主分别核对 |
| 静态片段 | 选当前宿主文本 | classification、phase-order、user-challenge-trigger、eng-architecture-override、outside-skip、verification、final-summary、audit、important-gates | 逐片段构建 |
| 改变用户方向或争议前提 | 不自动决定，不增加中途业务确认 | 保留到唯一最终业务关口；公共授权仍独立遵守 | 两宿主文字断言 |
| 阶段与复核时机 | 片段描述四阶段，主审深度不缩减 | 需求和工程主体检查前复核；Case 在实际用例准备和反证后、完整主审前使用自己的既有复核生成器 | 无重复 standalone 外审，无新增 fragment |
| 审计 | 不单独写声部行 | 填入 write-autoplan 事务的两个 voice 对象 | 事务约束和 Codex 零共识 |

## Dependencies

gen-planning-voice-protocol.ts；Autoplan 自身决定如何使用片段，生成器不执行模型或写账本。阶段顺序和业务调用时机引用 [Autoplan](../../autoplan-doc.md#public-integration-boundary)：需求 → 适用设计 → Case → 工程；需求及工程外部复核在各自前置调查后、主体检查前；Case 在实际用例准备及反证后、完整主审前复用自己的双路，带上下文一侧只用当时已有材料，不伪造主审结论。改变用户方向及争议前提留到唯一最终业务关口。仍使用现有 fragment，不为 Case 增加片段；公共隐私、外部动作和图片批准不被最终关口替代。

## Tests

test/gen-autoplan-voice-rules.test.ts；test/autoplan-dual-voice-checks.test.ts。免费检查片段和接线，付费才检查模型决策行为。
