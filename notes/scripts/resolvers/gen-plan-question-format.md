# gen-plan-question-format

`scripts/resolvers/gen-plan-question-format.ts`

## Purpose

[plan](../../plan-doc.md#phase-2-requirement-clarification) 使用 `{{PLAN_QUESTION_FORMAT}}` 决定需求梳理阶段什么时候问、问什么、怎么问。非阻塞未决项交给 [Plan 章节](gen-plan-sections.md#purpose)中的 `openQuestions` 字段，供 Plan 综合使用。

## Flow

```text
先用请求、之前的回答、仓库证据、测试和文档；已经定下的不再问；证据足够比较方案就不问
信息缺失或互相矛盾时，只有比较方案确实需要这个答案，且答案可能实质影响以下四项之一，才需要澄清：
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
| 缺失或矛盾的信息可能实质影响四项中的任一项，且需要先弄清这一点才能有依据地比较方案 | 按公共提问格式一次问一个，说明已知情况和 Plan 中依赖答案的部分；等到答复后再判断是否还要问。不把仓库事实当作偏好来问，比较方案前不让用户选实现细节 | 同上 | `test/gen-plan-question-format.test.ts`：四项提问条件、提问格式、等待和提问边界 |
| 本身不妨碍根据已有证据比较方案的未决项 | 放进 `openQuestions`；用户拒绝继续澄清时，将所有非阻塞未决项放进去 | 同上 | `test/gen-plan-question-format.test.ts`：这类未决问题进 openQuestions |
| 本轮澄清结束后，仍缺少比较方案所需的信息 | 停下并说清缺什么 | 同上 | `test/gen-plan-question-format.test.ts:36`：比较方案仍要靠猜测时才停，并指出还缺什么 |

## Dependencies

提问方式、工具不可用时的处理和有效答复由[公共提问格式](preamble/gen-ask-user-format.md#flow)规定。

## Tests

- `test/gen-plan-question-format.test.ts`：免费单测核对生成的规则文字，覆盖何时问、如何问、哪些未决项留下以及何时停下。
- `test/touchfiles.test.ts`：免费选测回归核对生成器改动时会选中下面两套付费测试。`test/test-select-cli.test.ts` 检查选测命令的预览和执行开关。

以下付费套件须另行批准后运行：

- `test/skill-e2e-planning-question-contract.test.ts`：请求已给齐四项工程事实时，检查 Plan 是否直接确认请求内复用的工程前提，不重复询问已知事实。
- `test/skill-e2e-plan-confirmation-effects.test.ts`：用户选择 Restart 并提出缓存寿命冲突后，检查 Plan 是否单独询问请求内去重和跨请求复用的取舍，且未发布 Plan、写入复核统计或写入正式 Plan 记录。
