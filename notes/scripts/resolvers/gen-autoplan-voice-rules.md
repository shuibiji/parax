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
最终决定 → mechanical 自动；taste 最终呈现；user challenge 保留用户方向并交最终关口
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 缺失或未知片段 | 失败 | 抛错，禁止原型链取值 | 空、未知、constructor、__proto__ |
| 三个规划片段 | 复用共享协议 | 调用 preflight 或 pass | 两宿主分别核对 |
| 静态片段 | 选当前宿主文本 | classification、phase-order、user-challenge-trigger、eng-architecture-override、outside-skip、verification、final-summary、audit、important-gates | 逐片段构建 |
| 改变用户方向 | 不自动决定 | 保留到最终关口 | 两宿主文字断言 |
| 审计 | 不单独写声部行 | 填入 write-autoplan 事务的两个 voice 对象 | 事务约束和 Codex 零共识 |

## Dependencies

gen-planning-voice-protocol.ts；Autoplan 自身决定如何使用片段，生成器不执行模型或写账本。

## Tests

test/gen-autoplan-voice-rules.test.ts；test/autoplan-dual-voice-checks.test.ts。免费检查片段和接线，付费才检查模型决策行为。
