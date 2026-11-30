# gen-capture-decisions

`scripts/resolvers/gen-capture-decisions.ts`

## Purpose

`{{CAPTURE_DECISIONS}}` 把会约束以后工作或会话的长期决定写进决定日志：用户确认的记 source=user，模型在授权范围内自己定下的记 source=agent。九个入口使用专属决定段；恢复正文只引用其写入时机。其他二级入口由恢复正文直接展开共用的 `DECISION_WRITE` 示例。plan 在 Accept 发布后记录本轮长期决定。按调用约定，plan-review、plan-design-review、plan-eng-review、plan-case-review 和四个设计入口应从第一步起使用即时规则，决定形成时就记录，不等 Plan 或设计产物发布。plan-review 收尾另写一条方向摘要。所有入口：同一决定已由 [Question Format](preamble/gen-ask-user-format.md#flow) 按新建或替换的要求记录完整的，沿用那条记录和它的 id，不再写一条。

工程评审的工程方向摘要由调用方在本轮 Ledger 写入成功后通过 write 接口提供，和即时规则记录的长期决定分别记录。

## Design Decisions

plan-review、plan-design-review、plan-eng-review、plan-case-review 以及 design-consultation、design-shotgun、design-html、design-review 的调用合同要求在入口载入 `CAPTURE_DECISIONS`。这条规则贯穿整个流程：不在结束时才调用。后续任一步形成会约束以后工作或会话的架构、范围、工具或供应商选择（用户明确确认的，或模型在授权范围内自己定下的），以及对既有长期决定的改口，立即记录后再继续当前业务步骤；已有明确确认不再追加一次确认。普通单轮选择、草稿和未获准建议不记，也不把每个设计选项、图片批准或 finding 都当作长期决定。

新决定使用 `write`，改口使用原决定准确 id 的 `supersede`；JSON 字段、作用范围、序列化和 `read-active` 沿用下面的长期决定规则。写入命令拒绝含指令注入内容、密钥或个人敏感信息的决定，退出 1，什么都不写。写入成功时，以命令返回的事件和 id 确认这次保存。每次即时写入尝试后读取全项目有效快照，只核对本次相关记录。回读成功且有诊断时，报告实际原因，保留返回的数组；回读失败不影响已确认的写入。写入结果未确认时，不拿以前的同名记录认领本次写入，也不自动重写。出错时说明受影响的决定，再继续原步骤。这里不要求 `PLAN_FILE`、`PLAN_SNAPSHOT` 或产物已经保存。

plan-review 的方向摘要把本轮模式、范围结果、结论和实际比较过的方案填入同一个对象，将完整对象序列化成一行 JSON，在同一次调用中从标准输入交给写入命令；它和工程评审的工程方向摘要按各自的收尾规则另写。图片批准、Taste、设计系统发布、Plan 写回和 Learning 各自按自己的确认、写入与调用时机执行，决定日志只记录长期决定，各业务产物仍按各自规则保存。

## Flow

```text
构建二级前言 → 有专属段时从该段取写入示例；其余入口在恢复正文展开同一示例

plan-review、plan-design-review、plan-eng-review、plan-case-review、design-consultation、design-shotgun、design-html、design-review：
  Skill 开始处加入即时规则 → 执行本 Skill 的业务步骤
  任一步出现决定
   ├─ 普通单轮选择、草稿、未获准建议或同一决定已由提问规则记录完整 → 不写，继续当前步骤
   └─ 形成长期决定（用户确认 source=user；模型授权内自定 source=agent）→ 立即记入长期决定 JSON
        ├─ 新决定 → write
        └─ 改口 → supersede <准确原决定 id>
        → 写入成功时，用返回的事件和 id 确认保存；写入失败时，说明实际错误及受影响的决定
        → 每次写入尝试后执行 read-active
           ├─ 回读成功且返回数组 → 只核对项目快照中的相关记录，报告实际诊断，继续当前步骤
           └─ 回读失败或未返回数组 → 说明回读失败的原因及受影响的决定，保留已确认的写入，继续当前步骤

plan-review：
  已接受的 Plan 发布成功、评审台账也写入成功后，写一条只属于当前分支的评审方向摘要：
  {"decision":"Plan review (<MODE>): <SCOPE_SUMMARY>","rationale":"<VERDICT>","alternatives_considered":"<ALTERNATIVES_CONSIDERED>","scope":"branch","source":"skill","confidence":8}
  填好摘要字段，将整个对象序列化为一行 JSON，作为本次 parax-decision.ts write 的标准输入
   └─ 失败 ─▶ 打印 “Decision Log write failed; the published Plan remains valid.” 和真实错误；不说已保存，不回滚、不阻止、不否定已发布的 Plan
  这条摘要和上面即时记录的长期决定分别记录；普通发现、风险和任务留在各自的产出里

plan-eng-review：
  本轮 Ledger 写入成功 → 调用方通过 write 另记工程方向摘要，与即时记录的长期决定分开

plan：
  Accept 的 Plan 发布并拿到严格快照（PLAN_SNAPSHOT）后，挑会约束以后 Plan 或会话的决定，用户确认的和模型在授权范围内自己定的都记；同一决定已由提问规则按新建或替换的要求记录完整的，沿用那条记录和 id，不再写；不照抄 Plan 各节、备选、任务、风险、草稿选择或评审发现；
  没有达到长期标准的 ─▶ 不写
  每条：{"decision":...,"rationale":...,"alternatives_considered":...,"scope":"repo","source":"user"|"agent","confidence":8}（用户确认的 user，模型自定的 agent）
        只对当前分支 ─▶ scope:"branch"；只对某个 issue ─▶ scope:"issue" 并给 issue 值
        同一次 Bash 调用里把序列化后的字符串赋给 DECISION_JSON，然后 printf '%s' "$DECISION_JSON" | bun parax-decision.ts write
        替换一条有效决定 ─▶ printf '%s' "$DECISION_JSON" | bun parax-decision.ts supersede "<目标 id>"
  决定内容直接序列化成 JSON 传给写入命令；成功返回实际保存的决定事件 JSON
  某条写入失败 ─▶ 原样打印两行：Plan published successfully. / Decision Log write failed: <真实错误>；继续其余已选决定
  全部尝试结束（或没有要写的）后：bun parax-decision.ts read-active
     ├─ 成功且返回数组 ─▶ 只核对相关记录；报告标准错误里的诊断，保留可用结果
     └─ 失败或未返回数组 ─▶ 说明实际原因，保留已确认的写入和已发布的 Plan
  独立调用继续 Handoff；借用并发布新 Plan 时完成适用收尾，再将正式路径和快照交还调用方
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 写入示例的位置 | 同一入口只放一份通用示例 | `DECISION_WRITE` 供捕获段与[恢复段](preamble/gen-context-recovery.md#flow)共用 | 对照实际入口和分段，另算评审方向摘要 |
| 即时规则入口（plan-review、三个计划评审、四个设计入口）形成长期决定（用户确认或模型授权内自定） | 在决定形成时立即记录，随后回到当前步骤 | Skill 开始处加入 `genCaptureDecisions` 的当前 Skill 分支；使用 write/supersede 和 read-active | 无 Plan、主产物尚未发布时也能记录；改口使用准确原 id；不延后至收尾 |
| 即时规则入口没有适用的新决定 | 不写，继续当前步骤 | 普通单轮选择、草稿、未获准建议及提问规则已记录完整的同一决定不重复调用写入命令 | 不强造决定，不把每次图片选择或评审发现当成长期约束 |
| 即时规则入口写入或回读失败 | 报告真实错误和保存情况，继续当前步骤 | 命令的真实返回 | 不声称 Plan 已发布或失败记录已保存，不跳到 Handoff |
| plan-review 收尾摘要 | Plan 发布、台账写入成功后另写一条分支范围的评审方向摘要，包含模式、范围结果、结论和比较过的方案，和即时记录的长期决定分别记录，失败不影响 Plan | `genCaptureDecisions("plan-review")`（`:12`） | `test/gen-capture-decisions.test.ts`：plan-review 的摘要字段、写入回读和失败处理 |
| plan-eng-review 收尾摘要 | 本轮 Ledger 写入成功后，调用方另记工程方向摘要 | 调用方使用既有 `write` 接口 | `test/gen-capture-decisions.test.ts`：生成文字说明摘要由调用方另写，并写明 Ledger 成功的前提 |
| 筛掉已记录完整的决定之后没有要写的（plan） | 不写，直接读有效快照 | `genCaptureDecisions(...)` | `test/gen-capture-decisions.test.ts`：没有就不写 |
| 新决定 | write | `parax-decision.ts write` | `test/gen-capture-decisions.test.ts`：三种作用范围和写入命令 |
| 替换决定 | supersede | `parax-decision.ts supersede` | `test/gen-capture-decisions.test.ts`：替换命令 |
| 写入失败（plan） | 打印固定两行，继续其余决定，保留已发布 Plan | 同上 | `test/gen-capture-decisions.test.ts`：plan 的失败处理 |
| 回读失败（plan） | 说明原因，保留已确认写入；按 Plan 的调用方式继续 | `parax-decision.ts read-active` | `test/gen-capture-decisions.test.ts`：回读失败不误报成写入失败 |

Plan 的适用收尾及返回位置见 [Capture Decisions](../../plan-doc.md#capture-decisions)。只借用需求重梳时，由父流程处理决定；本段的发布条件未满足。

## Dependencies

`bin/parax-decision.ts write`、`supersede <id>`、`read-active`（scope 为 repo、branch、issue 之一，source 为 user、skill、agent 之一）。

## Tests

`test/gen-capture-decisions.test.ts`、`test/jsonl-store.test.ts`。公共文本检查覆盖普通配置说明通过、指令注入拒绝；生成器覆盖 plan-review、三个计划评审和四个设计 Skill 在开始处得到即时规则、长期决定形成后立即记录（用户确认记 user，模型自定记 agent）、无 Plan 或未发布产物、新决定与改口、非长期决定和已由提问规则记录完整的同一决定不写、写入与回读失败不伪称 Plan 发布且返回当前步骤；plan-review 的方向摘要及比较方案的写入回读；plan 的发布前提、同一决定已记录完整时不再写、写入与回读失败的处理。

共享文本判断的调用方回归使用 `test/decision-log-contract.test.ts` 和 `test/learning-log-validation.test.ts`，检查决定和经验日志的写入与读取。
