# gen-preamble

`scripts/resolvers/gen-preamble.ts`

## Purpose

`genPreamble(tier, runtimeRootVar, binDir, skillName, model?, hostName?)` 按固定顺序拼出一级或二级公共前言（`tier` 取 `1 | 2`）。[占位注册](index.md#flow)先校验等级，再传入模板实际所属的入口名。`browse` 使用一级前言，其余 20 个带前言的入口使用二级前言。

两级共用[启动脚本](preamble/gen-preamble-bash.md#flow)（传入 `binDir`、`hostName`、`tier`）、[计划模式](preamble/gen-plan-mode.md#flow)（传入 `tier`、`hostName`）、[升级提醒](preamble/gen-upgrade-check.md#flow)（传入 `runtimeRootVar`）和[路由提议](preamble/gen-routing-injection.md#flow)（传入 `binDir`、`hostName`、`tier`）。路由提议之后，只有二级插入[宿主提问格式](preamble/gen-ask-user-format.md#flow)（传入 `hostName`）。接下来两级都在有内容时加入[模型补充规则](preamble/gen-model-overlay.md#flow)（传入 `model`），再加入本级的[语气规则](preamble/gen-voice-directive.md#flow)（传入 `tier`）。随后二级依次加入[中断恢复](preamble/gen-context-recovery.md#flow)（传入 `runtimeRootVar`、`skillName`）、[完整度](preamble/gen-completeness.md#flow)、[歧义处理](preamble/gen-confusion-protocol.md#flow)、[长会话健康](preamble/gen-context-health.md#flow)（传入 `skillName`）与[先查证据](preamble/gen-search-before-building.md#flow)（传入 `runtimeRootVar`）。最后两级均按 `tier` 与 `skillName` 生成[完成状态](preamble/gen-completion-status.md#flow)。

## Flow

```text
一级前言（tier = 1），按顺序：
  启动脚本 ─▶ 计划模式 ─▶ 升级提醒 ─▶ 路由提议
  ─▶ 模型补充规则（有内容时）─▶ 语气（一级）
  ─▶ 简短完成状态

二级前言（tier = 2），按顺序：
  启动脚本 ─▶ 计划模式 ─▶ 升级提醒 ─▶ 路由提议
  ─▶ 当前宿主的提问格式 ─▶ 模型补充规则（有内容时）─▶ 语气（二级）
  ─▶ 中断恢复 ─▶ 做完整 ─▶ 重大歧义先问 ─▶ 长会话健康
  ─▶ 先查证据 ─▶ 完成状态、经验回顾与 Plan Status Footer

拼接规则：空段略过，相邻非空段之间留一行空白（\n\n）
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 一级（`tier = 1`） | 按一级顺序拼各段并透传 `hostName`、`binDir`、`runtimeRootVar`、`skillName` | `genPreamble(1, ...)` | `test/preamble-assembly.test.ts`：三宿主核对一级各段顺序与启动参数透传 |
| 二级（`tier = 2`） | 按二级顺序拼各段，提问格式使用传入宿主；模型补充段有内容时只出现一次，放在提问格式之后 | `genPreamble(2, ...)` | `test/preamble-assembly.test.ts`：三宿主核对二级各段顺序、启动参数透传与模型补充段位置 |
| 直接调用未传模型 | 省去模型补充段。正式构建省略 `--model` 时，[构建入口](../gen-skill-docs.md#purpose)传入宿主默认模型 | `genModelOverlay` 未收到模型时返回空串 | `test/preamble-assembly.test.ts`：直接调用未传模型时无模型补充段 |
| 某段返回空串 | 略过该段，相邻两段只隔一行空白 | `sections.filter(Boolean).join("\n\n")` | `test/preamble-assembly.test.ts`：一、二级均过滤空段且不留多余空行 |
| 占位注册拒绝非法等级 | 抛错拦截，不调用组装器 | [占位注册的 Flow](index.md#flow) | `test/preamble-assembly.test.ts` 核对 `-1`；`test/gen-resolvers-index.test.ts` 核对其余非法等级与两种合法等级 |
| 计划模式规则的位置 | 紧跟启动脚本，在启动提示之前 | 两级共用顺序 | `test/preamble-assembly.test.ts`：计划模式规则在启动脚本之后、升级与路由提示之前 |
| 启动提示的位置 | 在计划模式之后，依次放入升级提醒和路由提议 | 两级共用顺序 | `test/preamble-assembly.test.ts`：两段启动提示的位置和顺序 |
| 先查证据和结尾三节的位置 | 一级只给简短完成状态；二级在先查证据后依次给出完成状态、经验回顾、Plan 页尾 | 两级共用顺序 | `test/preamble-assembly.test.ts`：核对结尾三个标题顺序和二级先查证据位置 |

## Dependencies

`scripts/resolvers/preamble/` 下的 13 个子生成器。

## Tests

`test/preamble-assembly.test.ts`、`test/gen-resolvers-index.test.ts`。
