# models

`scripts/models.ts`

## Purpose

列出构建认识的模型族，并把模型名换成模型族。构建入口用它解析 `--model`（`scripts/gen-skill-docs.ts:37`）；宿主配置的 `defaultModel` 用它的类型限定（`scripts/host-config.ts`）。

模型族决定前言里追加哪一份模型补充规则：`scripts/resolvers/preamble/gen-model-overlay.ts` 读取 `model-overlays/<模型族>.md`。目前只有 `model-overlays/claude.md`；选其他模型族时，前言里没有这一段。Claude 宿主默认用 `claude`，Codex 宿主默认用 `gpt`（`hosts/claude.ts:13`、`hosts/codex.ts:13`）。

模型族：`claude`、`opus-4-7`、`gpt`、`gpt-5.4`、`gemini`、`o-series`。

## Flow

```text
输入模型名，去掉首尾空白
 ├─ 空 ─▶ 不认识，返回 null
 ├─ 正好是某个模型族名 ─▶ 原样返回
 ├─ gpt-5.4，或以 gpt-5.4- 开头 ─▶ gpt-5.4
 ├─ gpt，或以 gpt- 开头 ─▶ gpt
 ├─ o 加数字，或以 o 加数字- 开头 ─▶ o-series
 ├─ claude-opus-4-7，或以 claude-opus-4-7- 开头 ─▶ opus-4-7
 ├─ claude，或以 claude- 开头 ─▶ claude
 ├─ gemini，或以 gemini- 开头 ─▶ gemini
 └─ 其他 ─▶ 不认识，返回 null
```

更具体的模型族先判断：`gpt-5.4` 在 `gpt` 之前，`opus-4-7` 在 `claude` 之前。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 正好是模型族名 | 原样返回 | `resolveModel`（`:23`） | `test/models.test.ts`：每个模型族名原样返回 |
| 前后有空白 | 去掉后再判断 | 同上 | `test/models.test.ts`：去掉首尾空白 |
| 带版本号的模型名 | 换成对应模型族 | 同上 | `test/models.test.ts`：版本号映射到模型族 |
| 同时符合具体族和通用族 | 取具体族 | 同上 | `test/models.test.ts`：先判断更具体的模型族 |
| 空字符串、只有空白、不认识的名字 | 返回 null，由调用方报错 | 同上 | `test/models.test.ts`：拒绝空名和未知名 |

## Dependencies

无。

## Tests

`test/models.test.ts`。
