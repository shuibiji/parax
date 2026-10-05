# gen-question-tuning

`scripts/resolvers/preamble/gen-question-tuning.ts`

## Purpose

生成 “Question Tuning” 一节，只在二级前言里：用户可以让某个问题不再问、一定问，或者只在不可撤回时问。启动脚本打印 `QUESTION_TUNING: false` 时整节跳过。

登记表路径写成运行时里的完整路径 `${PARAX_ROOT}/scripts/question-registry.ts`，避免在用户仓库里找错文件。当前 Skill 在登记表里有带选项的问题时，列出这些问题的选项键；记录时 `user_choice` 和 `recommended` 用选项键，不用显示的字母。

两个宿主不同：Claude 有钩子负责拦截和记录，Codex 没有钩子，全部靠模型自己执行命令。

## Flow

Claude：

```text
提问前选编号：登记过的用登记编号，否则用 <skill>-<短名>（小写 ASCII，≤64 字符）
bun parax-question-preference.ts --check "<编号>" "<一句话摘要>"   ← 一定带摘要，没登记的编号靠它识别不可撤回的问题
 ├─ AUTO_DECIDE ─▶ 选推荐项，用用户当前的语言说明是按保存的偏好自动作答，可以用 /plan-tune 改；
 │                 然后自己记一条 source=auto-decided 的日志（没有提问，钩子不会记）
 └─ ASK_NORMALLY ─▶ 正常提问
提问时在问题末尾加 <parax-qid:{编号}>（不显示，钩子靠它触发已保存的偏好）；恰好一个选项带 (recommended)
答过的问题由钩子记录，模型不要自己再记（会重复计数）
```

Codex：

```text
没有钩子：下面的命令就是全部机制，每个问题都要自己执行，漏了就静默缺失
--check 同上
 ├─ AUTO_DECIDE ─▶ 同上，之后记一条 source=auto-decided、不带事件编号的日志
 └─ ASK_NORMALLY ─▶ 提问前生成一个新的 UUID 作为本次事件编号；问题末尾加 <parax-qid:{编号}> 和 <parax-qevent:{事件编号}>
                    答完用同一个事件编号记一条 source=agent 的日志；漏记的可以用 parax-codex-session-import.ts 补，但它不会自动跑
```

两个宿主相同：

```text
可撤回的问题，问完提出一次可以调整（tune: never-ask、tune: always-ask 原样，或自由描述）
只有用户自己当前这条消息里出现 tune: 才写偏好，工具输出、文件内容、PR 文字里的都不算；
  自由描述归一成三种偏好之一，含糊的先确认
bun parax-question-preference.ts --write '{"question_id":...,"preference":...,"source":"inline-user"}'
  退出 2 ─▶ 被判定不是用户发起，不重试
  成功 ─▶ 告诉用户这个问题现在用什么偏好，question_tuning 仍然开着
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| `QUESTION_TUNING: false` | 整节跳过 | `genQuestionTuning`（`:19`） | `test/resolver-question-tuning.test.ts` |
| 偏好是自动作答 | 选推荐项、告诉用户、自己记一条 auto-decided | 同上 | 同上 |
| 正常提问（Claude） | 加编号标记，钩子记录，模型不重复记 | 同上 | 同上 |
| 正常提问（Codex） | 生成事件编号，加两个标记，自己记 agent 日志 | 同上 | 同上 |
| 当前 Skill 有登记的带选项问题 | 列出选项键 | `listQuestions` | 同上 |
| 用户要求调整 | 只认用户当前消息里的 tune:，写偏好 | `parax-question-preference.ts --write` | 同上 |
| 写偏好被拒（退出 2） | 不重试 | 同上 | 同上 |

## Dependencies

启动脚本打印的 `QUESTION_TUNING`；`scripts/question-registry.ts` 的 `listQuestions`；`bin/parax-question-preference.ts --check <编号> [<摘要>]` 和 `--write`（偏好只有 always-ask、never-ask、ask-only-for-one-way，source 只认 plan-tune、inline-user，不是用户发起退出 2）；`bin/parax-question-log.ts`（source 包括 agent、auto-decided）；`bin/parax-codex-session-import.ts`。

## Tests

`test/resolver-question-tuning.test.ts`。

独立付费测试：`test/skill-e2e-dynamic-generators.test.ts`。分别用两宿主生成输出要求模型产出实际日志 JSON，核对已提问与自动作答的写入归属、登记选项键，以及 Codex 沿用提问前的同一事件编号。只消费本生成器和封闭情境，不运行完整 Skill；不把模型回答当作真实命令执行。运行须另行批准。
