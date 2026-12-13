# gen-implementation-parallelism-advisory

`scripts/resolvers/gen-implementation-parallelism-advisory.ts`

## Purpose

plan-eng-review 用 `{{IMPLEMENTATION_PARALLELISM_ADVISORY}}` 生成评审指令，autoplan 运行工程评审时也用这段指令。评审根据当前完整 Plan 的实施步骤分析哪些工作可以并行，只把建议写在评审输出里，不写入 `## Implementation Tasks` 或 Plan 的其他章节。AGY 可介绍并行工作区与原生子代理，不在评审中实际派工。再次运行工程评审或由 `/parax-autoplan` 汇总任务都会重写 `## Implementation Tasks`，`/parax-ship` 会读取该节以识别本分支应完成的工作。

## Flow

```text
生成评审指令：分析当前完整 Plan 的实施步骤
  ├─ hostName 为 codex：举例说明可用不同的 Git 工作树或并行工作区，提醒不要派工
  ├─ hostName 为 agy：介绍并行工作区和 invoke_subagent，不派工
  └─ hostName 为 claude、未指定或取其他值：向用户举例说明可用 Claude Code 的 Agent 工具隔离工作树，或使用并行工作区
建议只写在评审输出里，不写入 Plan 的任何章节
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Claude（`hostName` 为 `claude`、未指定或取其他值） | 向用户举例说明可选的隔离方式，如 Agent 工具的 `isolation: "worktree"` 或并行工作区 | `genImplementationParallelismAdvisory` | 单测检查隔离示例，并比较缺省宿主和 Claude 的返回文本 |
| Codex（`hostName` 为 `codex`） | 介绍不同的 Git 工作树或并行工作区，提醒不要派工 | `genImplementationParallelismAdvisory` | 单测检查生成指令的工作区示例和禁派工说明；成品测试检查建议段在任务段之前，使用通用工作区措辞 |
| AGY（`hostName` 为 `agy`） | 介绍并行工作区与原生 `invoke_subagent`，不派工 | `genImplementationParallelismAdvisory` | 单测核对原生工具名、禁派工说明和无 Claude 隔离参数 |
| 三家宿主 | 分析完整 Plan 的实施步骤，只在评审输出中给建议 | `genImplementationParallelismAdvisory` | 单测检查分析对象、禁写 Plan 的要求、任务节的重写与`/parax-ship` 读取该节的用途 |

## Dependencies

无。

## Tests

- `test/gen-implementation-parallelism-advisory.test.ts`：检查三家宿主的生成指令和缺省宿主的输出。
- `test/codex-agent-generation.test.ts`：直接调用生成器核对宿主差异，检查 Codex 成品的章节顺序、建议段用语和全文隔离语法。
