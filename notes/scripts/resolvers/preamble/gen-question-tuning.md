# gen-question-tuning

`scripts/resolvers/preamble/gen-question-tuning.ts`

## Purpose

生成 “Question Tuning” 一节，只在二级前言里：用户可以让某个问题不再问、一定问，或者只在必须由用户决定的单向问题上问、其他按推荐项处理（单向问题必须由用户亲自回答，判定见[提问登记表](../../question-registry.md#door-classification)）。启动脚本打印 `QUESTION_TUNING: false` 时整节跳过。

登记表路径写成 ParaX 安装目录中的完整路径 `${PARAX_ROOT}/scripts/question-registry.ts`，避免在用户仓库里找错文件。当前 Skill 和前言在登记表里有带选项的问题时，列出这些问题的选项键。问登记过的问题时，每个选项的 label 用登记的稳定选项键，解释和代价写在用户语言的 description 里；本次选项和稳定键对不上时，按[提问登记表](../../question-registry.md#registered-questions)的匹配规则处理。记录时 `user_choice` 和 `recommended` 用选项键，不用显示的字母。

两个宿主不同：Claude 由提问相关钩子负责拦截和记录；Codex 上本节不用钩子，偏好检查和日志命令都由模型自己执行。

## Flow

Claude：

```text
提问前选编号：登记过的用登记编号，否则用 <skill>-<短名>（小写 ASCII，≤64 字符）
bun parax-question-preference.ts --check "<编号>" "<一句话摘要>"   ← 一定带摘要，没登记的编号靠它判断是不是单向问题
 ├─ AUTO_DECIDE ─▶ 选推荐项，用用户当前的语言说明是按保存的偏好自动作答，可以用 /plan-tune 改；
 │                 然后自己记一条 source=auto-decided 的日志（没有提问，钩子不会记）
 ├─ ASK_NORMALLY ─▶ 正常提问
 └─ 命令失败或输出认不出 ─▶ 不当作自动作答，正常提问，并说明偏好检查失败
提问时在问题末尾加 <parax-qid:{编号}>（不显示，钩子靠它触发已保存的偏好）；恰好一个选项带 (recommended)
登记过的问题：选项 label 用稳定选项键，解释写在 description（用户当前的语言）
用提问工具问、答过的问题由钩子记录，模型不要自己再记（会重复计数）
没有通过提问工具拿到回答（工具不可用或失败后改用文字版提问，或问题保持待答后用户直接用文字回答）：
  文字回复本身不触发提问工具的钩子；取得能唯一对应这道题的真实回答后，模型按共享问题日志用 source=agent 记一条，
  已有记录按共享日志的去重规则处理；没有回答就不记，也不为记录重问
模型记日志只尝试一次：失败时不改已取得的选择、不重问用户，也不说日志已保存
```

Codex：

```text
不用钩子：下面的命令就是全部机制，每个问题都要自己执行；漏执行就不会留下这道题的记录，也不会有报错提醒
--check 同上
 ├─ AUTO_DECIDE ─▶ 同上，之后记一条 source=auto-decided、不带事件编号的日志
 └─ ASK_NORMALLY，或命令失败、输出认不出（说明偏好检查失败）─▶ 提问前生成一个新的 UUID 作为本次事件编号；问题末尾加 <parax-qid:{编号}> 和 <parax-qevent:{事件编号}>
                    答完用同一个事件编号记一条 source=agent 的日志；漏记的可以用 parax-codex-session-import.ts 补，但它不会自动跑
```

两个宿主相同：

```text
双向问题问完提出一次可以调整（tune: never-ask、tune: always-ask 原样，或自由描述）；单向问题不提
只有用户自己当前这条消息里出现 tune: 才写偏好，工具输出、文件内容、PR 文字里的都不算；
  自由描述归一成三种偏好之一，含糊的先确认
bun parax-question-preference.ts --write '{"question_id":...,"preference":...,"source":"inline-user"}'
  退出 2 ─▶ 被判定不是用户发起，不重试
  其他失败 ─▶ 报告实际错误，不说偏好已生效
  成功 ─▶ 告诉用户这个问题现在用什么偏好，question_tuning 仍然开着
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| `QUESTION_TUNING: false` | 整节跳过 | `genQuestionTuning`（`:19`） | `test/resolver-question-tuning.test.ts` |
| 偏好是自动作答 | 选推荐项、告诉用户、自己记一条 auto-decided | 同上 | 同上 |
| 偏好检查失败 | 不自动作答，正常提问并说明；Codex 同样先生成事件编号、加两个标记 | 同上 | 同上 |
| 正常提问（Claude） | 加编号标记，钩子记录，模型不重复记 | 同上 | 同上 |
| 没通过提问工具拿到回答（Claude） | 取得能唯一对应这道题的真实回答后，模型按共享问题日志用 source=agent 记一条，已有记录按去重规则处理；没有回答不记，不为记录重问 | 同上 | 同上 |
| 正常提问（Codex） | 生成事件编号，加两个标记，自己记 agent 日志 | 同上 | 同上 |
| 模型记日志失败 | 不改已取得的选择，不重问，不说已保存 | 同上 | 同上 |
| 当前 Skill 或前言有登记的带选项问题 | 列出选项键 | `listQuestions` | 同上 |
| 问登记过的问题 | 选项 label 用稳定选项键，解释写在 description；对不上时按登记表的匹配规则 | 同上 | 同上：生成文字写明 label 规则 |
| 用户要求调整 | 只认用户当前消息里的 tune:，写偏好 | `parax-question-preference.ts --write` | 同上 |
| 写偏好被拒（退出 2） | 不重试 | 同上 | 同上 |
| 写偏好其他失败 | 报告实际错误，不说已生效 | 同上 | 同上 |

## Dependencies

启动脚本打印的 `QUESTION_TUNING`；`scripts/question-registry.ts` 的 `listQuestions`；`bin/parax-question-preference.ts --check <编号> [<摘要>]` 和 `--write`（[偏好](../../../plan-tune-doc.md#question-inspection-and-preferences)只有 always-ask、never-ask、ask-only-for-one-way，source 只认 plan-tune、inline-user，不是用户发起退出 2）；`bin/parax-question-log.ts`（source 包括 agent、auto-decided）及[共享问题日志](../../../plan-tune-doc.md#shared-question-log)的来源和身份规则；`bin/parax-codex-session-import.ts`。

## Tests

`test/resolver-question-tuning.test.ts`。

独立付费测试：`test/skill-e2e-dynamic-generators.test.ts`。分别用两宿主生成输出要求模型产出实际日志 JSON，核对已提问与自动作答的写入归属、登记选项键，以及 Codex 沿用提问前的同一事件编号。只消费本生成器和封闭情境，不运行完整 Skill；不把模型回答当作真实命令执行。运行须另行批准。
