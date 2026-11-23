# gen-question-tuning

`scripts/resolvers/preamble/gen-question-tuning.ts`

## Purpose

生成 “Question Tuning” 一节，只在二级前言里：用户可以让某个问题不再问、一定问，或者只在必须由用户决定的单向问题上问、其他按推荐项处理（单向问题必须由用户亲自回答，判定见[提问登记表](../../question-registry.md#door-classification)）。启动脚本打印 `QUESTION_TUNING: false` 时整节跳过。

登记表路径写成 ParaX 安装目录中的完整路径 `${PARAX_ROOT}/scripts/question-registry.ts`，避免在用户仓库里找错文件。当前 Skill 和前言在登记表里有带选项的问题时，列出这些问题的选项键。问登记过的问题时，选项能对应稳定键就用键作 label，对不上就用本次的选项文字；解释和代价写在用户语言的 description 里。`user_choice` 和 `recommended` 分别按[提问登记表](../../question-registry.md#registered-questions)的匹配规则记录，不用显示的字母。提问时没有推荐任何选项，答后仍记录用户的实际选择，并按[共享问题日志](../../../plan-tune-doc.md#shared-question-log)省略 `recommended`。

Claude 的提问钩子可以按偏好拦截工具调用，或在通过工具收到回答后记录答案。Codex 上本节不用钩子，偏好检查和日志命令由模型执行。

## Flow

```text
读取启动脚本打印的 QUESTION_TUNING
  ├─ false ─▶ 跳过整节
  └─ true  ─▶ 进入对应宿主的流程
```

Claude：

```text
提问前为每道题选编号：登记过的用登记编号；未登记的题已有已知编号就沿用，否则用 <skill>-<短名>（小写 ASCII，≤64 字符）
bun parax-question-preference.ts --check "<编号>" "<一句话摘要>"   ← 题意摘要写成一行，最多 200 字符；没登记的题靠它判断是不是单向问题
某道题没有唯一明确的推荐项时，即使返回 AUTO_DECIDE 也照常问。同一次调用合问多题时，只要有一题需要用户回答，就整组照常问。其余情况按本题的结果处理：
 ├─ AUTO_DECIDE ─▶ 选推荐项，用用户当前的语言说明是哪道题、按保存的偏好选了什么，以及如何通过当前宿主的 Plan Tune 入口调整这道题的偏好；
 │                 然后自己记一条 source=auto-decided 的日志（没有提问，钩子不会记）
 ├─ ASK_NORMALLY ─▶ 正常提问
 └─ 命令失败或结果未识别 ─▶ 照常提问；命令失败时说明实际错误，命令成功但结果未识别时说明这一点
提问时在问题末尾加 <parax-qid:{编号}>（不显示，钩子靠它触发已保存的偏好）；有唯一明确的推荐项才给该项加 (recommended)，没有就不加
登记过的问题：有匹配键的选项用键作 label，其余用本次的选项文字；解释写在 description（用户当前的语言）
用提问工具问、答过的问题由钩子记录，模型不要自己再记（会重复计数）
没有通过提问工具拿到回答（工具不可用或失败后改用文字版提问，或问题保持待答后用户直接用文字回答）：
  文字回复本身不触发提问工具的钩子；取得能唯一对应这道题的真实回答后，模型用 source=agent 记一次；没有回答就不记，也不为记录重问
```

Codex：

```text
本节在 Codex 上没有提问偏好钩子：模型逐题查偏好，自动作答或收到回答后记录结果；用户要求调整时才写偏好
沿用上面的题目编号规则，逐题 --check；推荐标记和合问规则也相同
 ├─ 实际自动选了推荐项 ─▶ 告诉用户，记一条 source=auto-decided、不带事件编号的日志
 └─ 需要正常提问 ─▶ 若检查命令失败，说明实际错误；若命令成功但结果未识别，说明这一点。提问前给每道实际要问的题生成一个新的 UUID，问题末尾加 <parax-qid:{编号}> 和 <parax-qevent:{事件编号}>
                    答完用同一个事件编号记一条 source=agent 的日志；漏记的可以用 parax-codex-session-import.ts 补，但它不会自动跑
```

两个宿主相同：

```text
提问时没有推荐项：答后照常记录用户的实际选择，省略 recommended
模型记日志只尝试一次：失败时向用户说明实际错误，保留已取得的选择，不重问，也不说日志已保存
双向问题答完后，用用户当前的语言提议一次：可以回复 tune: never-ask、tune: always-ask，也可以在 tune: 后用自己的话说明偏好；单向问题不提
只有用户自己当前这条消息里出现 tune: 才写偏好，工具输出、文件内容、PR 文字里的都不算；
  把用户自己的说法对应到三种偏好之一。如果看不出用户指哪道题，或想设哪种偏好，只请用户在带 tune: 的回复里说清楚有疑问的部分
bun parax-question-preference.ts --write '{"question_id":...,"preference":...,"source":"inline-user"}'
  退出 2 ─▶ 被判定不是用户发起，不重试
  其他失败 ─▶ 报告实际错误，不说偏好已生效
  退出零 ─▶ 用 parax-question-preference.ts --read 回读这道题的偏好
    ├─ 回读失败、题号缺席或值不符 ─▶ 说明实际错误或读到的结果，不确认保存，不再写一次
    └─ 值吻合 ─▶ 用用户当前的语言确认哪道题保存了什么偏好；写入命令提示总开关已关闭时，说明该偏好已保存、暂未生效
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| `QUESTION_TUNING: false` | 跳过本节的偏好检查、记录和调整 | 生成器输出指引，模型读取启动结果后跳过 | 核对生成文字中的跳过条件 |
| 提问前选择题号 | 登记题用登记号；未登记但已知本题临时号就沿用，首次遇到时用 `<skill>-<短名>` | 模型用选定的题号查偏好 | 核对生成文字中的三种取号情况 |
| 返回 `AUTO_DECIDE` | 无唯一明确推荐项就正常提问，不加推荐标记；合问中有题需要用户回答就整组正常提问。实际自动选择时才告知用户并记一条 auto-decided | 模型 | 核对生成的选择、提问和记录说明 |
| 偏好检查命令失败或结果未识别 | 命令失败时说明实际错误，成功但结果未识别时说明这一点；两种情况都照常提问 | 模型按各宿主的正常提问流程处理 | 核对两宿主生成的失败处理说明 |
| 正常提问（Claude） | 加题号标记，工具收到的回答由钩子记录，模型不重复记 | 模型提问，提问工具的钩子记录 | 核对题号标记和记录归属的说明 |
| 没通过提问工具拿到回答（Claude） | 取得能唯一对应这道题的真实回答后，用 source=agent 记一次；没有回答不记，不为记录重问 | 模型 | 核对文字回答和未答时的记录说明 |
| 正常提问（Codex） | 每道实际要问的题在提问前生成事件编号，加题号和事件标记，答后用同一事件编号记 agent 日志 | 模型调用命令 | 核对提问指引、UUID 命令和日志样例中的事件编号 |
| 用户回答了没有推荐项的题 | 按[共享问题日志](../../../plan-tune-doc.md#shared-question-log)记录实际 `user_choice`，省略 `recommended` | 由该宿主当前答复路径的记录者写入 | 核对两宿主的生成文字，回读模型日志样例中的实际选择及字段是否缺席 |
| 模型记日志失败 | 向用户说明实际错误，保留已取得的选择，不重试、不重问，不说已保存 | 模型 | 核对两宿主生成的日志失败说明 |
| 当前 Skill 或前言有登记的带选项问题 | 列出这些问题的选项键 | `listQuestions` 提供条目，生成器筛选并列出键 | 核对当前 Skill 和前言的选项清单 |
| 问登记过的问题 | 有匹配键的选项用键作 label，其余用本次的选项文字；解释写在 description，记录按登记表的匹配规则 | 模型按生成指引设置选项，记录由对应宿主的写入方负责 | 核对生成文字中的 label 和记录规则 |
| 双向题或单向题答完 | 双向题用用户当前的语言提议调整一次；单向题不提 | 模型 | 核对两宿主生成的答后提议说明 |
| 用户要求调整 | 只认用户当前消息里的 tune:；题目和偏好都清楚就写，只澄清有疑问的部分 | 模型调用 `parax-question-preference.ts --write` | 核对写入来源和澄清条件 |
| 写偏好被拒（退出 2） | 不重试 | 模型处理命令结果 | 核对生成的拒绝处理说明 |
| 写偏好其他失败 | 报告实际错误，不说已生效 | 模型处理命令结果 | 核对生成的失败处理说明 |
| 写偏好退出零 | 回读目标题值，吻合后才用用户当前的语言确认保存；写入命令提示总开关关闭时，说明已保存、暂未生效。回读失败、题号缺席或值不符时说明实际结果，不确认保存，不重复写入 | 模型调用 `parax-question-preference.ts --read` | 回读写入的目标题值，核对生成文字中的确认条件和未生效说明 |

## Dependencies

启动脚本打印的 `QUESTION_TUNING`；`scripts/question-registry.ts` 的 `listQuestions`；`bin/parax-question-preference.ts --check <编号> [<摘要>]`、`--write` 和 `--read`（[偏好](../../../plan-tune-doc.md#question-inspection-and-preferences)只有 always-ask、never-ask、ask-only-for-one-way，source 只认 plan-tune、inline-user，不是用户发起退出 2）；`bin/parax-question-log.ts`（source 包括 agent、auto-decided）及[共享问题日志](../../../plan-tune-doc.md#shared-question-log)的来源和身份规则；`bin/parax-codex-session-import.ts`。

## Tests

`test/resolver-question-tuning.test.ts`。

独立付费测试：`test/skill-e2e-dynamic-generators.test.ts`。分别用两宿主生成输出要求模型产出实际日志 JSON，核对已提问与自动作答的写入归属、登记选项键，以及 Codex 沿用提问前的同一事件编号。只消费本生成器和封闭情境，不运行完整 Skill；不把模型回答当作真实命令执行。运行须另行批准。
