# gen-codegraph-probe

`scripts/resolvers/gen-codegraph-probe.ts`

## Purpose

`{{CODEGRAPH_PROBE}}`，由 autoplan、implement、plan-case-review、plan-design-review、plan-eng-review、plan-review、review 使用：关于代码的每个说法都要来自 Codegraph 或当前仓库的证据，否则标成未核实，不编。

## Flow

```text
调用 /codegraph（外部适配器），由它负责探测；调用方只按结果降级：
 ├─ 退出 0，没有 reason，或 reason 不以 “staleness check skipped” 结尾 ─▶ 索引是新的，结构化数据都能用
 ├─ 退出 0，reason 以 “staleness check skipped” 结尾 ─▶ 判断不了索引新旧（不是 Git 仓库、没有源文件或读不到修改时间），
 │      不算“新的”：和退出 2 一样，能用但关键结论要对照当前工作区核实
 ├─ 退出 2 ─▶ 索引可能落后于工作区，谨慎使用，关键发现对照当前工作区核实
 └─ 退出 1 ─▶ 不可用，走下面的降级顺序
不要重跑 codegraph 自己的探测（降级步骤照常执行）
降级顺序：
  1 Context Mode 可用且源码或输出很大 ─▶ 用它搜索、过滤、汇总或只取需要的证据
  2 宿主原生的仓库搜索和精确读文件
  3 上面都不可用时才用 shell 搜索
不要找到一个文件就停：顺着导入、注册、调用方和直接依赖找，直到证据够用
没有索引时要有的证据：模块和构建结构、相关代码、调用关系、修复或重构范围、关键结论的第二条核实路径
标注来源：
  [source: codegraph, current]
  [source: codegraph, cross-verified against working tree]
  [source: repository search, non-indexed]
  [confidence: partial call graph]
  [source: not obtained]
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 索引是新的 | 直接用 | `genCodegraphProbe`（`:17`） | `test/gen-codegraph-probe.test.ts`：四种探测结果的处理 |
| 判断不了新旧或已落后 | 用，但关键结论对照工作区核实 | 同上 | 同上 |
| 不可用 | 按三层降级 | 同上 | `test/gen-codegraph-probe.test.ts`：降级顺序 |
| 没有索引 | 按证据表收集，不在第一个文件停 | 同上 | `test/gen-codegraph-probe.test.ts`：没有索引时要的证据 |
| 输出结论 | 按来源标注 | 同上 | `test/gen-codegraph-probe.test.ts`：五种来源标注 |

## Dependencies

/codegraph Skill 和 `bin/parax-codegraph.ts` 的探测结果（退出 0、1、2，以及 “staleness check skipped” 原因）。

## Tests

`test/gen-codegraph-probe.test.ts`；接线另见 `test/codegraph-advisory-contract.test.ts`。
