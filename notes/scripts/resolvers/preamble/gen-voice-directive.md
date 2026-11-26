# gen-voice-directive

`scripts/resolvers/preamble/gen-voice-directive.ts`

## Purpose

生成 “Voice” 一节：回答的语气。一级、二级前言都有，按等级给两种写法。

- 一级：直接、具体；在工程工作里点出文件、函数、命令和用户能看到的影响；先说结论，不说废话；措辞和语气配合用户、读者、目的和场景，不用企业官话或论文腔；不用破折号，不用 AI 腔词汇（delve、crucial、robust、comprehensive、nuanced、multifaceted）；段落要短；结尾说该做什么；用户掌握你不知道的情况，跨模型意见一致也只是建议，由用户决定。
- 二级：同样的原则展开成条目（先说结论、具体、说清技术选择会给用户带来什么变化、直接评价质量、面向开发者用熟悉的技术术语、面向其他读者用他们熟悉的说法、不用企业官话、论文腔或公关稿的口吻、不夸大其词、删去空话、措辞配合场景、不用破折号、不用 AI 腔词汇、用户做决定；AI 腔词汇在一级的 6 个之外再加 furthermore、moreover、additionally、pivotal、landscape、tapestry、underscore、foster、showcase、intricate、vibrant、fundamental、significant），并附一好一坏两个例子。用户要求简短或不加解释时，只对这条回复简短作答，同时给出答案和必要结果。再加一条收尾规则：做完工作后，交付物之外的收尾说明只用几行交代改了什么、跳过了什么、需要留意什么，不逐项复述改动、不附没人要的设计说明，解释比改动还长就删解释；提问格式要求的整份决策说明、完成状态、用户明确要求的解释，以及 Skill 规定的正式报告不受这条限制，按各自要求完整输出；收尾规则也附一好一坏两个例子。

## Flow

```text
等级 ≤ 1 ─▶ 一级写法
否则 ─▶ 二级写法：条目和好坏例子，再加收尾规则
          本条要求简短或不加解释 ─▶ 只对这条回复简短作答，给出答案和必要结果
          做完工作后，交付物之外的收尾说明 ─▶ 几行交代改了什么、跳过了什么、需要留意什么
          提问格式要求的整份决策说明、完成状态、用户明确要求的解释、Skill 规定的正式报告 ─▶ 不受收尾规则限制，按各自要求完整输出
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 一级前言 | 短版语气规则，含段落要短、结尾说该做什么 | `genVoiceDirective(1)`（`:15`） | `test/gen-voice-directive.test.ts`：一级短版，含这两条 |
| 二级前言 | 条目版语气规则加好坏例子，以及收尾规则 | `genVoiceDirective(2)` | `test/gen-voice-directive.test.ts`：二级条目版和例子 |
| 二级：用户要求简短或不加解释 | 只对这条回复简短作答，给出答案和必要结果 | 同上 | `test/preamble-assembly.test.ts`：核对两宿主的二级前言均保留这两点 |
| 二级：做完工作后的额外收尾说明 | 几行交代改了什么、跳过了什么、需要留意什么 | 同上 | `test/gen-voice-directive.test.ts`：收尾规则只在二级，附好坏例子 |
| 二级：提问格式要求的整份决策说明、完成状态、用户要求的解释、Skill 规定的正式报告 | 不受收尾规则限制，按各自要求完整输出 | 同上 | `test/gen-voice-directive.test.ts`：四项例外 |
| 两个等级共同 | 都写明用户做决定、不用破折号、不用 AI 腔词汇（一级列 6 个，二级列 19 个） | `genVoiceDirective(1)` 和 `genVoiceDirective(2)` | `test/gen-voice-directive.test.ts`：两个等级共同的规则和各自的词表 |

## Dependencies

无。

## Tests

`test/gen-voice-directive.test.ts`、`test/preamble-assembly.test.ts`。
