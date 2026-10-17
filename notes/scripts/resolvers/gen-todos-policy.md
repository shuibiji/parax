# gen-todos-policy

`scripts/resolvers/gen-todos-policy.ts`

## Purpose

项目待办（仓库根目录的 `TODOS.md`）的公共规则。所有正式读写都由 `bin/parax-todos.ts` 完成：模型只决定要做哪种操作，并提供一份临时的语义 JSON；格式化的 Markdown 只由命令写入，模型从不直接读写它。

这个文件提供四样东西：

- `{{TODOS_POLICY:<模式>}}`：五种模式。按模式直接引用它的 Skill 如下。
  - read：autoplan、plan、plan-design-review、plan-eng-review、plan-review、plan-case-review、qa-only
  - add：autoplan、plan-design-review、plan-eng-review、plan-review、plan-case-review
  - review：qa、review
  - ship：ship
  - failure：经测试失败归属规则（`gen-test-failure-triage.ts`）间接用于 implement、review、ship
  - 另外，add 模式也经完成度审计（`gen-review-completion-audit.ts`）间接用于 review。
- `TODOS_SKILL_ACCESS`：所有 Skill 对待办的访问级别，取值为 read-write、read、write、ignore。plan-case-review 为 read-write，case-review 为 ignore；后者不借复审增加或完成项目待办。
- `validateTodosSkillAccess`：核对这张表和实际的 Skill 一一对应，少了或多了都报出来。
- `genTodosFormat`：构建时由 `scripts/gen-skill-docs.ts` 写成 `docs/TODOS-format.md`，内容包括正式格式、临时输入格式和命令说明。它不注入任何 Skill。

## Direct Consumers

[Design Review](../../design-review-doc.md#review-5-4) 在报告和索引回读后直接复用既有 check、add、annotate-fixed 命令及正式输入格式，不展开本生成器的 add／review 模式，不新增模式或占位。该入口的业务是仅更新已有文件、自动记入本轮新延期问题并标注确实修好的旧条目，不逐项询问 Add／Skip；其他调用方的决定规则不变。

先 check，missing 就跳过，invalid 或读取失败就停止待办流程；只有已有 canonical 文件才调用写入命令，不能借 add 的创建能力改变“缺席不创建”。新增输入使用公共格式已有 sourceKey 和字段；同一输入重试保持来源，旧条目标注用严格读取返回的准确 id。不把可覆盖的审查报告路径或重复的 finding 编号独自当成跨次来源，不增加设计专用身份、字段或 writer。写后再 check，核对目标内容与无关条目；不调用 complete。

写入命令非零退出时，保留原输入和诊断，先用既有 check 核实目标条目的实际状态，不能据退出码保证没有写入。check 成功后按原 sourceKey 或返回的 id 核对完整内容；确认已保存的不重复操作，确认未保存的按调用方原失败规则处理。check 为 missing 时如实说明文件缺席，invalid、读取失败或内容不能对应时停止这条待办流程，保留结果未确认。核实不代替原有批准、不自动增加重试，也不宣称回滚或推翻其他已成功产物。

## Flow

读取（CHECK，read、review、ship 三种模式都先做这一步）：

```text
bun ${PARAX_ROOT}/bin/parax-todos.ts check
 ├─ 退出 0 ─▶ 唯一有效的状态，用返回的 content、open、completed；不直接读返回的 target 或根目录的 TODOS.md
 ├─ 退出 3 且 status: "missing" ─▶ 没有待办，属于正常的可选状态
 └─ 其他退出、JSON 坏了、已有文件格式错 ─▶ 停止这条待办流程，不当作没有，也不用部分内容继续
completed 里的是历史，不是当前工作
写操作非零 → 保留原输入和诊断 → check
  ├─ canonical 且准确条目与本次完整内容一致 → 确认实际保存，不重复操作
  ├─ canonical 且确认未保存，或 missing → 如实报告，按调用方原失败规则处理
  └─ invalid／读取失败／条目或内容无法对应 → 停止待办流程，保存结果未确认
核实不增加自动重试，不代替批准，也不回滚其他已成功产物
```

直接消费：

```text
Design Review report/index readback → check
  missing → skip; do not init/add
  invalid/error → stop this TODO flow and report actual results
  canonical → new deferred findings: existing add with stable source input
            → genuinely fixed existing items: annotate-fixed with returned id
            → check and verify the actual result; no extra Add/Skip question, no complete
```

各模式：

```text
read ─▶ 读取，然后不写、不标注、不完成任何条目
add ─▶ 提议的待办逐条处理：本次运行已决定的不再问；没决定的展示具体条目，问一次 Add 或 Skip
        Skip ─▶ 不写；不把几条独立的待办捆在一次批准里
        Add ─▶ 用 Write 按 docs/TODOS-format.md 的字段和顺序写一份临时 JSON（不写 Markdown），
               sourceKey 由产出的 Skill、选中的 Plan 或运行身份、发现的身份组成且稳定
               bun parax-todos.ts add "$TODO_INPUT"，读返回的编号、状态和 changed
               完全相同的重试是空操作；已标 Fixed 或已完成的条目语义字段不可改，改了就停
        这条路从不完成条目
review ─▶ 读取；把 open 记录和本次评审的文件和证据交叉核对；推迟的发现走 add 流程
          当前改动确实修好了某条已有待办 ─▶ 用它返回的 id 写临时 JSON（id、当前 Skill、分支、UTC 日期），
              bun parax-todos.ts annotate-fixed "$TODO_INPUT" ─▶ 只加上“已修复、待发布”的标注，不移动条目
          修复不确定或只修了一部分 ─▶ 保持未完成，不标注
          只有 Ship 能把条目移到 ## Completed
failure ─▶ 只在归属判断确认真实失败仍未解决、且用户明确选 Add 之后用；Skip 不写
           临时 JSON：component=Tests、title、what、why、context、effort、priority=P0、sourceKey
           bun parax-todos.ts add "$TODO_INPUT"；不建占位、复选框或残缺条目；成功后把原有失败当作不阻塞，继续
ship ─▶ 读取
        没有文件 ─▶ 问 Create 或 Skip；Create ─▶ bun parax-todos.ts init（由代码创建空的正式结构）
        已有文件格式错 ─▶ 带着确切的校验错误停下；没有整理或整文件替换的路径
        正式文件 ─▶ 把每条 open 记录和真实发布的差异、确切的发布范围、它的“已修复”标注比较；
                   只完成 what 全部满足且有 fixed 字段的条目，不确定的保持未完成
                   每条：临时 JSON（id、X.Y.Z 版本、UTC 日期），bun parax-todos.ts complete "$TODO_INPUT"
                   完全相同的重试是空操作；同一编号换了版本或日期就是冲突，停下
        最后 bun parax-todos.ts stats，在发布总结里写已完成的编号和剩余各优先级数量
其他模式名或没给 ─▶ 构建报错
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Design Review 直接消费 | 保留上游业务，不套 add／review 的提问步骤 | 报告后 check；仅已有正式文件才 add／annotate-fixed，再 check | 无新模式、无逐项询问、缺席不创建、不代替 Ship 完成 |
| check 退出 0 | 用解析结果，不直接读文件 | CHECK（`:72`） | `test/gen-todos-policy.test.ts`：三种读取结果 |
| check 退出 3 | 当作没有待办 | 同上 | 同上 |
| check 其他结果 | 停止待办流程 | 同上 | 同上 |
| 写入非零后的核实 | 确认已保存不重复；确认未保存或文件缺席如实报告；不能确认则停止待办流程 | 用 check 返回的正式内容及原 sourceKey／准确 id 核对，后续遵从调用方原失败规则 | 写前失败、写后读回失败、missing、invalid 和内容冲突分开；不以错误保证零写入 |
| read 模式 | 只读 | `genTodosPolicy("read")`（`:151`） | `test/gen-todos-policy.test.ts`：只读模式不写 |
| add 模式 | 逐条问，Add 才写，Skip 不写 | ADD（`:81`） | `test/gen-todos-policy.test.ts`：逐条确认和新增命令 |
| review 模式 | 交叉核对，确实修好才标注 | REVIEW（`:92`） | `test/gen-todos-policy.test.ts`：只标注不移动 |
| failure 模式 | 用户选 Add 后写 P0 测试待办 | FAILURE（`:107`） | `test/gen-todos-policy.test.ts`：失败待办的固定字段 |
| ship 模式没有文件 | 问 Create 或 Skip | SHIP（`:131`） | `test/gen-todos-policy.test.ts`：没有文件时询问创建 |
| ship 模式正式文件 | 只完成满足且已标注的条目，最后统计 | 同上 | `test/gen-todos-policy.test.ts`：完成条件和统计 |
| 未知模式 | 构建报错 | `genTodosPolicy` | `test/gen-todos-policy.test.ts`：未知模式报错 |
| 访问分类 | 和实际 Skill 一一对应 | `validateTodosSkillAccess`（`:46`） | `test/gen-todos-policy.test.ts`：缺分类和多余分类都报出 |
| 格式说明 | 写成 docs/TODOS-format.md | `genTodosFormat`（`:174`） | `test/todos-format-generation.test.ts` |

## Dependencies

`bin/parax-todos.ts` 的 `check`（缺失退出 3，正式文件退出 0 并返回 status、target、content、open、completed，格式错退出 2）、`init`、`add`、`annotate-fixed`、`complete`、`stats`；`docs/TODOS-format.md`。

## Tests

`test/gen-todos-policy.test.ts`；另见 `test/todos-policy.test.ts`、`test/todos-format-generation.test.ts`。Design Review 的直接命令消费由其 Skill 定向验证，不能据此增加生成器模式；验证新增和标注后的结果能由同一正式 reader 消费，且保留其他调用方的确认与发布规则。

独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 的 `TODO read rejects malformed data`。只把本生成器和封闭情境交给模型，核对决定，不运行整份 Skill；该场景不证明真实工具执行。运行须另行批准。
