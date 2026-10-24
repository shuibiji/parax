# gen-preamble

`scripts/resolvers/gen-preamble.ts`

## Purpose

把公共前言的各段按固定顺序拼起来，供 `{{PREAMBLE}}` 使用（`scripts/resolvers/index.ts` 的 `resolvePreamble`，等级只能是 1 或 2，否则报错）。20 个 Skill 带前言：learn、upgrade 用一级，其余 18 个用二级（等级表见 `scripts/gen-skill-docs.ts` 的 `SKILL_PREAMBLE_TIERS`）。plan-case-review 和 case-review 都用二级；哪些入口带 Plan 页脚见[完成状态](preamble/gen-completion-status.md)。

一次性提示（升级提醒、回答详略、首次使用提示、路由提议）紧跟计划模式和项目标识，排在其他规则之前；二级前言里提问格式排在模型补充规则之前，让提问格式先成为默认规则，模型补充规则只做补充；两级都以完成状态结束，二级的先查证据紧挨在完成状态之前。

构建参数 `--explain-level=terse`（见[构建入口](../gen-skill-docs.md)）生成简洁前言：写作风格保留 `## Writing Style` 标题，正文缩成一行 “Terse mode (build-time): skip jargon glossing, outcome-framing layer, and decision-impact closers. Lead with the answer.”；做完整、重大歧义先问、长会话健康三节不输出；其他各节和默认构建相同。默认构建输出完整各节，回答是否简短由运行时的回答详略设置决定。

## Flow

```text
一级前言（tier1），按顺序：
  启动脚本 ─▶ 计划模式 ─▶ 项目标识 ─▶ 升级提醒 ─▶ 回答详略 ─▶ 首次使用提示 ─▶ 路由提议
  ─▶ 模型补充规则 ─▶ 语气（按等级）─▶ AI 只是待验证的提议 ─▶ 自然表达 ─▶ 工具选择
  ─▶ 完成状态

二级前言（tier2），按顺序：
  启动脚本 ─▶ 计划模式 ─▶ 项目标识 ─▶ 升级提醒 ─▶ 回答详略 ─▶ 首次使用提示 ─▶ 路由提议
  ─▶ 提问格式 ─▶ 模型补充规则 ─▶ 语气（按等级）─▶ AI 只是待验证的提议 ─▶ 自然表达 ─▶ 工具选择
  ─▶ 中断恢复 ─▶ 写作风格 ─▶ 做完整 ─▶ 重大歧义先问 ─▶ 长会话健康 ─▶ 提问偏好
  ─▶ 先查证据 ─▶ 完成状态

构建时简洁模式 ─▶ 写作风格只留标题和一行简洁说明；做完整、重大歧义先问、长会话健康不输出

genPreamble：等级是 2 用二级，否则用一级；空段丢掉；整体用
<!-- PREAMBLE (tier N) --> 和 <!-- /PREAMBLE --> 包起来
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 一级 | 按一级顺序拼各段，包上等级标记 | `tier1`、`genPreamble` | `test/preamble-assembly.test.ts`：等级标记写实际等级；一级各段齐全、顺序与流程图一致 |
| 二级 | 按二级顺序拼各段；模型补充规则只出现一次且在提问格式之后 | `tier2` | `test/preamble-assembly.test.ts`：二级各段顺序与流程图一致；只有一段模型补充规则，位置在提问格式之后 |
| 没有指定模型 | 不放模型补充规则 | `genModelOverlay` 返回空 | `test/preamble-assembly.test.ts`：没有模型就不放补充规则 |
| 某段返回空（如构建时简洁模式下的做完整） | 丢掉，不留空行 | `.filter(Boolean)` | `test/preamble-assembly.test.ts`：两个等级都过滤空段 |
| 等级不是 1 或 2 | 报错 | `resolvePreamble`（`scripts/resolvers/index.ts`） | `test/preamble-assembly.test.ts`：非法等级报错 |
| 计划模式规则的位置 | 紧跟启动脚本，在各种一次性提示之前 | 两级的顺序 | `test/preamble-assembly.test.ts`：计划模式规则在启动脚本之后、一次性提示之前 |
| 一次性提示的位置 | 在计划模式和项目标识之后、其他规则之前；两级都有路由提议 | 两级的顺序 | `test/preamble-assembly.test.ts`：四段一次性提示的位置和顺序 |
| 先查证据和完成状态的位置 | 两级都以完成状态结束；先查证据只在二级，紧挨在完成状态之前 | 两级的顺序 | `test/preamble-assembly.test.ts`：完成状态是最后一节；先查证据只出现在二级，紧挨在完成状态前面 |
| 构建时简洁模式 | 写作风格只留标题和一行简洁说明；做完整、重大歧义先问、长会话健康不输出；其他各节不变 | 构建上下文的简洁模式交给 `genPreamble` | `test/preamble-assembly.test.ts`：简洁构建与默认构建只差这四节 |

## Dependencies

`scripts/resolvers/preamble/` 下的 21 个文件；构建上下文的简洁模式（[占位注册](index.md)）。

## Tests

`test/preamble-assembly.test.ts`。
