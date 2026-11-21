# gen-plan-question-format

`scripts/resolvers/gen-plan-question-format.ts`

## Purpose

`{{PLAN_QUESTION_FORMAT}}`，由 plan 使用：需求梳理阶段什么时候问、问什么、怎么问。非阻塞未决项交给 [Plan 章节](gen-plan-sections.md#purpose)中的 `openQuestions` 字段，供 Plan 综合使用。

## Flow

```text
先用请求、之前的回答、仓库证据、测试和文档；已经定下的不再问；证据足够比较方案就不问
只有信息缺失或互相矛盾，且可能实质影响以下四项中的任一项时，才需要澄清：
  1 要改的行为  2 必须不变的行为  3 哪些在范围内、哪些明确不做  4 证明完成的证据
按公共提问格式，一次只问一个未决问题，说明已知情况，以及 Plan 的哪一部分取决于答案
问题还在等答复时就等；取得结果后，再判断是否还需要提问
不把仓库里查得到的事实变成偏好问题；比较方案之前不让用户选实现细节
本身不妨碍根据已有证据比较方案的未决项放进 openQuestions；用户不想再回答时，把这类未决问题都放进去
只有剩下的未决问题会让方案比较变成猜测时才停下，并说清还缺什么
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 证据足够 | 不问 | `genPlanQuestionFormat`（`:11`） | `test/gen-plan-question-format.test.ts`：证据足够不问、已定的不重问 |
| 缺失或矛盾的信息可能实质影响四项中的任一项，且需要先弄清这一点才能有依据地比较方案 | 一次问一个；待答时等待，有结果后再判断是否还要问 | 同上 | `test/gen-plan-question-format.test.ts`：四件事和一次一问 |
| 本身不妨碍根据已有证据比较方案的未决项 | 放进 openQuestions | 同上 | `test/gen-plan-question-format.test.ts`：这类未决问题进 openQuestions |
| 本轮澄清结束后，仍缺少比较方案所需的信息 | 停下并说清缺什么 | 同上 | 同上 |

## Dependencies

提问方式、工具不可用时的处理和有效答复由[公共提问格式](preamble/gen-ask-user-format.md#flow)规定。

## Tests

`test/gen-plan-question-format.test.ts`。
