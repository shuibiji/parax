# gen-capture-decisions

`scripts/resolvers/gen-capture-decisions.ts`

## Purpose

`{{CAPTURE_DECISIONS}}` 把会约束以后工作或会话的长期决定写进决定日志：用户确认的记 `source=user`，模型在授权范围内自己定下的记 `source=agent`。九个入口使用专属决定段；恢复正文只引用其写入时机（其中 `plan` 分段时指明命令位于 `sections/plan-writing.md`）。其他二级入口由恢复正文直接展开共用的 `DECISION_WRITE` 示例。`plan` 在 Accept 发布后记录本轮长期决定。按调用约定，`plan-review`、`plan-design-review`、`plan-eng-review`、`plan-case-review` 和四个设计入口从第一步起使用即时规则，决定形成时就记录，不等 Plan 或设计产物发布。`plan-review` 结束阶段另写一条方向摘要。所有入口：同一决定已由 [Question Format](preamble/gen-ask-user-format.md#flow) 按新建或替换的要求记录完整的，沿用那条记录和它的 id，不再重复写入。

## Design Decisions

`plan-review`、`plan-design-review`、`plan-eng-review`、`plan-case-review` 以及 `design-consultation`、`design-shotgun`、`design-html`、`design-review` 在入口载入 `CAPTURE_DECISIONS`。这条规则从第一步起全程生效：后续任一步形成会约束以后工作或会话的架构、范围、工具或供应商选择（用户明确确认的，或模型在授权范围内自己定下的），以及对既有长期决定的改口，立即记录后再继续当前业务步骤；已有明确确认不再追加确认。普通单轮选择、草稿和未获准建议跳过，也不把每个设计选项、图片批准或 finding 都当作长期决定。这里无需先有 `PLAN_FILE`、`PLAN_SNAPSHOT` 或已保存产物。

新决定使用 `write`，改口使用原决定准确 id 的 `supersede`。写入成功时直接以命令返回的保存事件和 id 作为确认；结果未确认时不自动重写，也不用旧的同文记录充当确认。写入出错时报告实际错误并点明受影响的决定，再继续当前步骤。

`plan-review` 的方向摘要把本轮模式、范围结果、结论和实际比较过的方案填入同一个对象，序列化成一行 JSON 从标准输入交给 `write`，和上面即时记录的长期决定分开记录。其他 Skill 产物与记录保留各自的确认、写入与时机规则，决定日志从不替代它们。

## Flow

```text
构建二级前言 → 有专属段时从该段取写入示例；其余入口在恢复正文展开同一示例

plan-review、plan-design-review、plan-eng-review、plan-case-review、design-consultation、design-shotgun、design-html、design-review：
  Skill 开始处加入即时规则 → 执行本 Skill 的业务步骤
  任一步出现决定
   ├─ 普通单轮选择、草稿、未获准建议或同一决定已由提问规则记录完整 → 跳过写入，继续当前步骤
   └─ 形成长期决定（用户确认 source=user；模型授权内自定 source=agent）→ 立即记入长期决定 JSON
        ├─ 新决定 → write
        └─ 改口 → supersede <准确原决定 id>
        写入结果
         ├─ 成功 → 用返回的事件和 id 确认
         ├─ 结果不明 → 不自动重写，也不用同文旧记录确认
         └─ 失败 → 报告真实错误并点明受影响的决定，继续当前步骤

plan-review：
  已接受的 Plan 发布成功、Plan Review Ledger 也写入成功后，写一条只属于当前分支的评审方向摘要：
  {"decision":"Plan review (<MODE>): <SCOPE_SUMMARY>","rationale":"<VERDICT>","alternatives_considered":"<ALTERNATIVES_CONSIDERED>","scope":"branch","source":"skill","confidence":8}
  填好摘要字段，将整个对象序列化为一行 JSON，作为本次 parax-decision.ts write 的标准输入
   └─ 失败 ─▶ 打印 “Decision Log write failed; the published Plan remains valid.” 和真实错误；不说已保存，不回滚、不阻止、不否定已发布的 Plan
  这条摘要和上面即时记录的长期决定分别记录；普通发现、风险和任务留在各自的产出里

plan：
  Accept 的 Plan 发布并拿到严格快照（PLAN_SNAPSHOT）后，挑会约束以后 Plan 或会话的决定，用户确认的和模型在授权范围内自己定的都记；同一决定已由提问规则按新建或替换的要求记录完整的，沿用那条记录和 id，不再写；不照抄 Plan 各节、备选、任务、风险、草稿选择或评审发现；
  没有达到长期标准的 ─▶ 跳过写入
  每条：{"decision":...,"rationale":...,"alternatives_considered":...,"scope":"repo","source":"<user|agent>","confidence":8}
        只对当前分支 ─▶ scope:"branch"；只对某个 issue ─▶ scope:"issue" 并给 issue 值
        同一次 Shell 调用里把序列化后的字符串赋给 DECISION_JSON，然后 printf '%s' "$DECISION_JSON" | bun parax-decision.ts write
        替换一条有效决定 ─▶ printf '%s' "$DECISION_JSON" | bun parax-decision.ts supersede "<目标 id>"
  成功返回实际保存的决定事件和 id；结果不明时不自动重写，也不用同文旧记录确认
  某条写入失败 ─▶ 原样打印两行：Plan published successfully. / Decision Log write failed: <真实错误>；继续其余已选决定，保留已发布 Plan
  独立调用继续 Handoff；被其他流程调用时完成适用后续步骤，再将正式路径和快照交还调用方
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 写入示例的位置 | 同一入口只放一份通用示例 | `DECISION_WRITE` 供捕获段与[恢复段](preamble/gen-context-recovery.md#flow)共用 | `test/gen-capture-decisions.test.ts`：20 个二级入口各自只含一份通用示例 |
| 即时规则入口（`plan-review`、三个计划评审、四个设计入口）形成长期决定 | 在决定形成时立即记录，随后回到当前步骤 | Skill 开始处加入 `genCaptureDecisions` 的当前 Skill 分支；使用 `write` / `supersede` | 无 Plan、主产物尚未发布时也能记录；改口使用准确原 id |
| 即时规则入口无适用新决定 | 跳过写入，继续当前步骤 | 普通单轮选择、草稿、未获准建议及提问规则已记录完整的同一决定跳过写入 | 不强造决定，不把每次图片选择或评审发现当成长期约束 |
| 即时规则入口写入失败 | 报告真实错误并点明受影响的决定，继续当前步骤 | 命令的真实返回 | 不声称失败记录已保存，继续当前步骤 |
| `plan-review` 方向摘要 | Plan 发布、Ledger 写入成功后另写一条分支范围的评审方向摘要，包含模式、范围结果、结论和比较过的方案，和即时记录的长期决定分别记录，失败不影响 Plan | `genCaptureDecisions("plan-review")` | `test/gen-capture-decisions.test.ts`：`plan-review` 的摘要字段、写入和失败处理 |
| 筛掉已记录完整的决定之后没有要写的（`plan`） | 跳过写入，直接按调用方式继续 | `genCaptureDecisions("plan")` | `test/gen-capture-decisions.test.ts`：无长期决定时跳过写入 |
| 新决定 | `write` | `parax-decision.ts write` | `test/gen-capture-decisions.test.ts`：三种作用范围和写入命令 |
| 替换决定 | `supersede` | `parax-decision.ts supersede` | `test/gen-capture-decisions.test.ts`：替换命令 |
| 新建或替换的结果不明 | 不自动重写，也不用同文旧记录确认本次写入 | 各入口共用的 `DECISION_WRITE` | `test/gen-capture-decisions.test.ts`：检查写入结果不明时的两项要求 |
| 写入失败（`plan`） | 打印固定两行，继续其余决定，保留已发布 Plan | `genCaptureDecisions("plan")` | `test/gen-capture-decisions.test.ts`：`plan` 的失败处理 |

Plan 的适用后续步骤及返回位置见 [Capture Decisions](../../plan-doc.md#capture-decisions)。只借用需求重梳时，由父流程处理决定；本段的发布条件未满足。

## Dependencies

`bin/parax-decision.ts write`、`supersede <id>`（`scope` 为 `repo`、`branch`、`issue` 之一，`source` 为 `user`、`skill`、`agent` 之一）。

## Tests

`test/decision-log-plan-wiring.test.ts` 核对 Plan 模板的发布、读回、记录和交接顺序。`test/gen-capture-decisions.test.ts` 覆盖 20 个二级入口单份写入示例与 `plan` 分段位置指引、`plan-review` 与三个计划评审及四个设计入口在决定段载入即时规则、长期决定形成后立即记录（用户确认记 `user`，模型自定记 `agent`）、无 Plan 或未发布产物、新决定与改口、非长期决定和已由提问规则记录完整的同一决定跳过写入、写入失败点明受影响决定并继续当前步骤、`plan-review` 方向摘要写入及失败保留已发布 Plan、`plan` 发布后记录与写入失败处理。
