# question-registry

`scripts/question-registry.ts`

## Purpose

登记可以记住用户偏好的固定问题。登记过的问题有固定的编号、所属 Skill、类别、能否撤回和选项。

谁在用：

- 前言的提问偏好一节（`scripts/resolvers/preamble/gen-question-tuning.ts`）：把登记表的路径和每个问题的选项写进 Skill 文字，提问前按编号查偏好。
- `scripts/one-way-doors.ts`：判断问题能否自动作答。
- `lib/registry-load.ts`：运行时加载登记表。

现在只登记了一个问题：`plan-publication-approve`。它属于 /plan，类别是 approval，可以撤回，选项是 accept、revise、restart。

## Flow

```text
getQuestion(编号)
 ├─ 登记表自己有这个编号 ─▶ 返回定义
 └─ 没有，包括 constructor、__proto__ 这类原型链上的名字 ─▶ 返回 undefined
listQuestions() ─▶ 返回全部定义
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 查登记过的编号 | 返回完整定义 | `getQuestion`（`:43`） | `test/question-registry.test.ts`：按编号返回登记的问题 |
| 查没登记的编号或原型链名字 | 返回 undefined | 同上 | `test/question-registry.test.ts`：未知名字和原型链名字都查不到 |
| 列出全部 | 每一项都能用自己的编号查到 | `listQuestions`（`:51`） | `test/question-registry.test.ts`：每一项都登记在自己的编号下 |
| 登记的问题要出现在提问它的 Skill 里 | Skill 模板和生成产物带这个编号 | 各 Skill 模板 | `test/question-registry-production-wiring.test.ts`：每个编号都出现在对应 Skill 的源文件和产物里 |

## Dependencies

无。

## Tests

`test/question-registry.test.ts`；接线另见 `test/question-registry-production-wiring.test.ts`。
