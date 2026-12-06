# gen-voice-directive

`scripts/resolvers/preamble/gen-voice-directive.ts`

## Purpose

两级前言都生成 “Voice” 一节，要求首句直接回答用户的问题，省去免责套话。事实直接说；推测要标明，并给出依据；还有未知之处，就说清缺什么信息、去哪里查。转述按目标语言的习惯表达，保留原意、立场和语气。代码、路径、固定标识、引文和要求照录的原文保持原样。

- 一级：工程问题按需点出文件、行号、函数、命令、真实输出和用户能看到的影响；措辞和语气配合用户、读者、目的和场景，不用企业官话或论文腔；不用破折号，不用 AI 腔词汇（delve、crucial、robust、comprehensive、nuanced、multifaceted）；段落要短；结尾说该做什么；用户掌握你不知道的情况，跨模型意见一致也只是建议，由用户决定。
- 二级：工程结论点明文件、函数和行号；报告跑过的检查时，给出实际命令和输出，有相关评测结果或实测数值也一并写明。其余要求按条说明（先说结论、说清技术选择会给用户带来什么变化、直接评价质量、面向开发者用熟悉的技术术语、面向其他读者用他们熟悉的说法、不用企业官话、论文腔或公关稿的口吻、不夸大其词、删去空话、措辞配合场景、不用破折号、不用 AI 腔词汇、段落要短、结尾说下一步、用户做决定；AI 腔词汇在一级的 6 个之外再加 furthermore、moreover、additionally、pivotal、landscape、tapestry、underscore、foster、showcase、intricate、vibrant、fundamental、significant），并附一好一坏两个例子。用户要求简短或不加解释时，只对这条回复简短作答，同时给出答案和必要结果。再加一条收尾规则：做完工作后，交付物之外的收尾说明只用几行交代改了什么、跳过了什么、需要留意什么，不逐项复述改动、不附没人要的设计说明，解释比改动还长就删解释；提问格式要求的整份决策说明、完成状态、用户明确要求的解释，以及 Skill 规定的正式报告不受这条限制，按各自要求完整输出；收尾规则也附一好一坏两个例子。

## Flow

```text
两级都先直答，推测给依据，未知说明去哪里查；转述自然，要求照录的内容保留原样
等级 ≤ 1 ─▶ 一级写法
否则 ─▶ 二级写法：段落要短，结尾说下一步；条目和好坏例子，再加收尾规则
          本条要求简短或不加解释 ─▶ 只对这条回复简短作答，给出答案和必要结果
          做完工作后，交付物之外的收尾说明 ─▶ 几行交代改了什么、跳过了什么、需要留意什么
          提问格式要求的整份决策说明、完成状态、用户明确要求的解释、Skill 规定的正式报告 ─▶ 不受收尾规则限制，按各自要求完整输出
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 一级前言 | 短版语气规则，含段落要短、结尾说该做什么 | `genVoiceDirective(1)` | `test/gen-voice-directive.test.ts`：一级短版，含这两条 |
| 二级前言 | 段落要短，结尾交代下一步；条目版语气规则加好坏例子，以及收尾规则 | `genVoiceDirective(2)` | `test/gen-voice-directive.test.ts`：核对工程结论的位置、实跑命令和输出，以及好坏例子 |
| 二级：用户要求简短或不加解释 | 只对这条回复简短作答，给出答案和必要结果 | 同上 | `test/gen-voice-directive.test.ts`：核对简短作答时仍给出答案和必要结果；`test/preamble-assembly.test.ts`：核对两个宿主的一级、二级前言中，Voice 正文与对应等级的生成结果逐字一致 |
| 二级：做完工作后的额外收尾说明 | 几行交代改了什么、跳过了什么、需要留意什么 | 同上 | `test/gen-voice-directive.test.ts`：收尾规则只在二级，附好坏例子 |
| 二级：提问格式要求的整份决策说明、完成状态、用户要求的解释、Skill 规定的正式报告 | 不受收尾规则限制，按各自要求完整输出 | 同上 | `test/gen-voice-directive.test.ts`：四项例外 |
| 两个等级共同 | 首句直答，交代推测依据和未知之处，转述保留原意、引文照录；用户做决定，不用破折号和 AI 腔词汇（一级列 6 个，二级列 19 个） | `genVoiceDirective(1)` 和 `genVoiceDirective(2)` | `test/gen-voice-directive.test.ts`：两个等级共同的规则和各自的词表 |

## Dependencies

无。

## Tests

`test/gen-voice-directive.test.ts`、`test/preamble-assembly.test.ts`。
