# gen-make-ai-speak-like-a-human

`scripts/resolvers/preamble/gen-make-ai-speak-like-a-human.ts`

## Purpose

生成 “Make AI Speak Like a Human” 一节，来自 `PARAX.md`。两条路径用到它：

- 一级、二级前言都有，所以 20 个带前言的 Skill 都有；
- 8 个不带前言的 Skill（bdd、careful、checklists、config、freeze、tdd、unfreeze、upgrade）用 `{{MAKE_AI_SPEAK_LIKE_A_HUMAN}}` 直接引用。

内容：这条规则管每一次输出里 AI 自己写的话和获准转述的内容；先理解用户真正的意思再选词，用清楚、直接、自然的话回答，语气配合用户、读者、目的和场景；转述时保留意思，按目标语言的习惯重新组织句子，不逐句翻译，不沿用原语言的句式；任务要求原样展示的内容（用户原文、引文、文件内容、代码标识、路径、固定的英文结构和状态文字）照原样保留，只把它周围的说明写自然；不乱说，不编事实，不改变用户的立场，不加没有根据的引申，不无故加强或减弱语气，保留事实和术语；返回前再读一遍，听起来不自然、像 AI 写的，或者措辞改变了意思，就把完整意思重新表达一遍，不逐词修补。

## Flow

```text
带前言的 Skill ─▶ 通过前言引用整节
不带前言的 8 个 Skill ─▶ 通过 MAKE_AI_SPEAK_LIKE_A_HUMAN 引用同一节
所有语言、格式、渠道的输出
 ├─ 要求原样展示的内容 ─▶ 照原样保留，周围的说明自然表达
 └─ AI 自己写的话和获准转述的内容
 ─▶ 先理解意思 ─▶ 按用户、读者、目的和场景自然表达
 ─▶ 保留事实和术语，不编造、不改变立场或无故增减语气；转述时不逐句翻译
 ─▶ 返回前重读
      ├─ 不自然、像 AI 或改了意思 ─▶ 按完整意思重写，不逐词修补
      └─ 以上三种情况都没有出现 ─▶ 返回
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 带前言的 Skill | 前言里输出整节 | `genMakeAiSpeakLikeAHuman`（`:13`） | `test/gen-make-ai-speak-like-a-human.test.ts`：先理解再表达、不逐句翻译、不改变意思、返回前重读 |
| 不带前言的 8 个 Skill | 模板占位输出同一节 | `{{MAKE_AI_SPEAK_LIKE_A_HUMAN}}` | `test/gen-make-ai-speak-like-a-human.test.ts`：8 个 Skill 的模板直接引用 |
| 准备输出 | 先理解，再按读者和场景自然表达，保留事实术语 | genMakeAiSpeakLikeAHuman 的通用规则 | test/gen-make-ai-speak-like-a-human.test.ts：理解与语义约束 |
| 要求原样展示的内容 | 照原样保留，只把周围的说明写自然 | 同一规则的适用范围 | test/gen-make-ai-speak-like-a-human.test.ts：原样内容不改写 |
| 重读时发现表达不自然、像 AI 写的，或改变了原意 | 重新表达完整意思，不逐词修补 | 返回前重读规则 | 同一测试核对是否要求重新表达完整意思 |
| 以上三种情况都没有出现 | 返回内容 | 不再触发重写条件 | 本项逐句核对生成文字 |

## Dependencies

无。

## Tests

`test/gen-make-ai-speak-like-a-human.test.ts`；另见 `test/parax-ethos-contract.test.ts`。
