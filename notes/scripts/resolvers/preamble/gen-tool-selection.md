# gen-tool-selection

`scripts/resolvers/preamble/gen-tool-selection.ts`

## Purpose

生成 “Tool Selection” 一节：每一步分别选用哪一层能力。一级、二级前言都有。Claude 的模型补充规则里“优先用专用文件工具”这一条只在第 3 层之内生效（`model-overlays/claude.md`）。

## Flow

```text
每一步单独选，选能用且合适的最高一层：
 1. ParaX 集成的第三方能力
 2. 用户或当前会话接入的其他第三方能力（MCP、插件和以后的集成）
 3. 代理自己的原生能力
合适比优先级重要：上一层不可用、不适合这一步、结果过期或不完整、或者失败，就往下一层
每一步重新判断，不为了“已集成”硬用某个工具
这不是固定的工具清单：新集成按类型进对应层；frontmatter 列出的工具只是预先授权，不代表合适，也不代表没列出的不能用
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 有合适的 ParaX 集成能力 | 用它 | `genToolSelection`（`:12`） | `test/preamble-assembly.test.ts`：先用合适且可用的集成，再退回原生能力 |
| 上一层不可用、不合适、过期、不完整或失败 | 往下一层 | 同上 | 同上 |
| 新的集成 | 进对应层，不改规则 | 同上 | `test/preamble-assembly.test.ts`：层级对现有和以后的工具开放 |
| 在前言里的位置 | 在先查证据之前 | `tier1` 的顺序 | `test/preamble-assembly.test.ts`：工具选择在证据规则之前 |
| Claude 的专用工具偏好 | 只在原生能力这一层生效 | `model-overlays/claude.md` | `test/preamble-assembly.test.ts`：Claude 专用工具限于原生层 |

## Dependencies

无。

## Tests

`test/gen-tool-selection.test.ts`、`test/preamble-assembly.test.ts`。

独立付费测试：`test/skill-e2e-dynamic-generators.test.ts`。核对模型在能力可用、结果过期不完整、能力失败或不适用时，为每一步重新选择合适的能力层级。只消费本生成器和封闭情境，不运行完整 Skill；不把模型回答当作真实命令执行。运行须另行批准。
