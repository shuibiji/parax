# gen-implementation-parallelism-advisory

`scripts/resolvers/gen-implementation-parallelism-advisory.ts`

## Purpose

`{{IMPLEMENTATION_PARALLELISM_ADVISORY}}`，由 plan-eng-review 使用（autoplan 跑工程评审时沿用这段）：生成一段说明，要求根据当前完整 Plan 的实施步骤分析哪些工作可以并行，帮用户把开发分到不同的工作区。只是建议，写在评审输出里，不写进 `## Implementation Tasks` 或 Plan 的其他节，因为再次运行或 autoplan 汇总会重写那一节，ship 也会把那里的勾选项当交付物。

## Flow

```text
生成面向当前完整 Plan 实施步骤的分析说明
  ├─ Claude ─▶ 可以用 Claude Code 的 Agent 工具加 isolation: "worktree"，或并行工作区
  └─ Codex ─▶ 只说分到不同的 git 工作区或并行工作区；不派发任何工作
两个宿主的建议都只写在评审输出里，不写进 Plan 的任何章节
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Claude | 给并行建议，可提到 Agent 工具的工作区隔离 | `genImplementationParallelismAdvisory`（`:29`） | `test/gen-implementation-parallelism-advisory.test.ts`：Claude 版提到工作区隔离 |
| Codex | 给并行建议，不派发工作 | 同上 | `test/gen-implementation-parallelism-advisory.test.ts`：Codex 版不提 Agent 工具且不派发 |
| 两个宿主 | 以当前完整 Plan 的实施步骤为分析对象；建议只放评审输出，不写进 Plan | 同上 | `test/gen-implementation-parallelism-advisory.test.ts`：两个宿主都使用完整 Plan 的输入说明，且建议不写进 Plan |

## Dependencies

无。

## Tests

`test/gen-implementation-parallelism-advisory.test.ts`。
