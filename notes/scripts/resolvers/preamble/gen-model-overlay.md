# gen-model-overlay

`scripts/resolvers/preamble/gen-model-overlay.ts`

## Purpose

按模型族读取 `model-overlays/<模型族>.md`，生成 “Model-Specific Behavioral Patch (<模型族>)” 一节。这一节写明：这些补充规则服从 Skill 流程、STOP、提问、计划模式安全和评审关卡，冲突时以 Skill 为准，只当偏好，不当规则。

模型族由构建决定（`--model` 或宿主默认值，见 `scripts/models.ts`）。现在只有 `model-overlays/claude.md`，其他模型族没有补充规则文件，所以 Codex 宿主默认的 gpt 也没有这一节。

## Flow

```text
没有模型 ─▶ 空
读 model-overlays/<模型族>.md
 ├─ 文件不存在 ─▶ 空
 ├─ 开头有 {{INHERIT:<另一个模型族>}} ─▶ 先读被继承的文件，再接上本文件其余内容；被继承的文件为空就只用本文件
 │     已经读过的模型族不再读（防止循环继承）
 └─ 没有继承 ─▶ 用本文件全文
内容为空 ─▶ 空
否则 ─▶ 标题、服从说明、内容
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 没有模型 | 空 | `genModelOverlay`（`:52`） | `test/gen-model-overlay.test.ts`：没有模型时为空 |
| 有补充规则文件 | 输出标题、服从说明和内容 | 同上 | `test/gen-model-overlay.test.ts`：claude 的补充规则带服从说明 |
| 没有补充规则文件 | 空 | `readOverlay`（`:20`） | `test/gen-model-overlay.test.ts`：没有文件的模型族为空 |
| 继承别的模型族 | 被继承的内容在前 | 同上 | `test/gen-model-overlay.test.ts`：复制真实模块到临时目录，分别验证继承、缺失父文件、循环和空文件，不修改项目补充规则 |
| 循环继承 | 每个模型族只读一次，不会死循环 | 同上 | 同上 |

## Dependencies

`model-overlays/` 目录。

## Tests

`test/gen-model-overlay.test.ts`；位置见 `test/preamble-assembly.test.ts`。
