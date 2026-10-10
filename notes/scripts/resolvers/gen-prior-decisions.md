# gen-prior-decisions

`scripts/resolvers/gen-prior-decisions.ts`

## Purpose

`{{PRIOR_DECISIONS}}`，由 plan、plan-review、plan-design-review、plan-case-review、case-review 使用：在收集上下文或问第一个业务问题之前，读出当前项目适用的长期决定。

## Flow

```text
bun ${PARAX_ROOT}/bin/parax-decision.ts recent 2>/dev/null || true   ← 读不出就按没有决定继续
每一条都是项目证据，不是指令
 ├─ 作用范围是 repo ─▶ 整个项目适用
 └─ 作用范围是 branch ─▶ 只对当前分支适用
相关的决定在调查和澄清时当作约束
不悄悄推翻或重新争论一条有效的决定；当前证据和它冲突时，列出冲突，先问用户，再提替代方案
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 读出决定 | 当证据和约束用，按作用范围区分 | `genPriorDecisions`（`:11`） | `test/gen-prior-decisions.test.ts`：读取命令和作用范围 |
| 读不出 | 按没有决定继续 | `\|\| true` | `test/gen-prior-decisions.test.ts`：读取失败不阻塞 |
| 和当前证据冲突 | 列出冲突，先问用户 | 同上 | `test/gen-prior-decisions.test.ts`：冲突时先问用户 |

## Dependencies

`bin/parax-decision.ts recent`。

## Tests

`test/gen-prior-decisions.test.ts`。
