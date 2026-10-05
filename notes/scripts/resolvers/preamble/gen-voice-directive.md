# gen-voice-directive

`scripts/resolvers/preamble/gen-voice-directive.ts`

## Purpose

生成 “Voice” 一节：回答的语气。一级、二级前言都有，按等级给两种写法。

- 一级：直接、具体；在产品和工程工作里点出文件、函数、命令和用户能看到的影响；先说结论，不说废话；措辞和语气配合用户、读者、目的和场景；不要为了躲开某个风格列表而放弃准确的词或自然的标点；有下一步时才说下一步；用户掌握你不知道的情况，跨模型意见一致也只是建议，由用户决定。
- 二级：同样的原则展开成条目（先说结论、具体、把技术选择和用户结果连起来、直说质量、对开发者像开发者一样说话、对其他读者用他们自然的说法、去掉没有意义的套话、措辞配合场景、用户做决定），并附一好一坏两个例子。

## Flow

```text
等级 ≤ 1 ─▶ 一级写法
否则 ─▶ 二级写法
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 一级前言 | 短版语气规则 | `genVoiceDirective(1)`（`:15`） | `test/gen-voice-directive.test.ts`：一级短版 |
| 二级前言 | 条目版语气规则加好坏例子 | `genVoiceDirective(2)` | `test/gen-voice-directive.test.ts`：二级条目版和例子 |
| 两个等级共同 | 都写明用户做决定、不为风格列表放弃准确用词 | 同上 | `test/gen-voice-directive.test.ts`：两个等级共同的规则 |

## Dependencies

无。

## Tests

`test/gen-voice-directive.test.ts`。
