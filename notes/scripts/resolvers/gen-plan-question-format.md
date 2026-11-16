# gen-plan-question-format

`scripts/resolvers/gen-plan-question-format.ts`

## Purpose

`{{PLAN_QUESTION_FORMAT}}`，由 plan 使用：需求梳理阶段什么时候问、问什么、怎么问。非阻塞未决项交给 [Plan 章节](gen-plan-sections.md#purpose)中的 `openQuestions` 字段，供 Plan 综合使用。

## Flow

```text
先用请求、之前的回答、仓库证据、测试和文档；已经定下的不再问；证据足够比较方案就不问
只问会实质改变下面四件事的缺失或矛盾信息：
  1 要改的行为  2 必须不变的行为  3 包含的范围和明确不做的事  4 证明完成的证据
每次只问一个还没定的问题：说明已知的情况，以及 Plan 的哪部分取决于这个答案；问完停下，等回答后再问下一个
不把仓库里查得到的事实变成偏好问题；比较方案之前不让用户选实现细节
暂时不影响比较方案的未决问题放进 openQuestions；用户不想再回答时，把这类未决问题都放进去
只有剩下的未决问题会让方案比较变成猜测时才停下，并说清还缺什么
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 证据足够 | 不问 | `genPlanQuestionFormat`（`:11`） | `test/gen-plan-question-format.test.ts`：证据足够不问、已定的不重问 |
| 有影响四件事的缺口 | 一次问一个，问完等回答 | 同上 | `test/gen-plan-question-format.test.ts`：四件事和一次一问 |
| 暂时不影响比较方案的未决问题 | 放进 openQuestions | 同上 | `test/gen-plan-question-format.test.ts`：这类未决问题进 openQuestions |
| 未决问题会让比较变成猜测 | 停下并说清缺什么 | 同上 | 同上 |

## Dependencies

无。

## Tests

`test/gen-plan-question-format.test.ts`。
