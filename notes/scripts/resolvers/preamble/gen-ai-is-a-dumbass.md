# gen-ai-is-a-dumbass

`scripts/resolvers/preamble/gen-ai-is-a-dumbass.ts`

## Purpose

生成 “AI Knows a Lot. It Is Still a Dumbass.” 一节，来自 `PARAX.md`。一级、二级前言都有，所以 20 个带前言的 Skill 都有。

内容：AI 是读过很多东西的系统，不是会思考的人；它用的知识来自人已经做出来的东西，新奇的组合不等于发明或判断。所以 ParaX 不从让 AI 发明方案开始，而是先看现有代码和真实世界已有的做法，弄清它们解决什么、为什么有效、需要什么条件、条件是否满足当前问题，再找能推翻方案的证据。只有基础可靠、可行性有证据、经得起反证的方案才完整实现；没有足够相似的可靠基础就直说；只有用户明确允许试验时才探索，探索要标明、要测试，不能把看起来合理的组合说成成熟方案。

## Flow

```text
从当前代码和真实世界已有做法开始，不把 AI 输出当作理解或发明的证明
 ─▶ 核实解决的问题、原理、所需条件、是否适用 ─▶ 查找能推翻方案的证据
 ├─ 基础可靠、可行性有证据且经得起反证 ─▶ 完整实现
 └─ 没有足够相似且可靠的基础 ─▶ 明说
      ├─ 用户明确授权试验 ─▶ 标为探索，测试，不说成成熟方案
      └─ 未授权 ─▶ 不自行开始探索实现
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 任何带前言的 Skill | 输出整节 | `genAiIsADumbass`（`:11`） | `test/gen-ai-is-a-dumbass.test.ts`：先看已有做法、找反证、探索要授权 |
| 可靠且适用的已有做法 | 核实原理、条件、可行性并查反证后完整实现 | genAiIsADumbass 输出调查与实施条件 | 直接测试和逐句核对生成文本 |
| 没有可靠基础 | 明说证据不足 | 不把合理组合说成成熟做法 | 逐句核对生成文本 |
| 用户明确允许试验 | 标为探索并测试 | 只在授权后探索 | test/gen-ai-is-a-dumbass.test.ts：授权条件 |
| 没有试验授权 | 不自行开始探索实现 | 同一授权条件的否分支 | 同一测试核对条件，非模型运行证明 |

## Dependencies

无。

## Tests

`test/gen-ai-is-a-dumbass.test.ts`；另见 `test/parax-ethos-contract.test.ts`。
