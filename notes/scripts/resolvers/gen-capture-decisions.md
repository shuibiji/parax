# gen-capture-decisions

`scripts/resolvers/gen-capture-decisions.ts`

## Purpose

`{{CAPTURE_DECISIONS}}` 把用户确认的长期决定写进决定日志。plan、plan-review、plan-design-review、plan-eng-review、plan-case-review 沿用 Plan 发布后的调用时机，plan-review 使用自己的方向摘要；design-consultation、design-shotgun、design-html、design-review 在长期决定形成时立即记录，不以 Plan 或设计产物发布为前提。

工程评审在本轮 Plan 和 Ledger 发布后处理长期决定。工程方向摘要仍由调用方通过既有 write 接口提供，本生成器只承接其后的长期决定及失败后续，不新增工程摘要分支。

## Design Decisions

四个设计入口在入口展开既有 `CAPTURE_DECISIONS`，作为整个流程中的即时规则，不在结束时才调用。后续任一步形成用户明确确认、会约束以后工作或会话的架构、范围、工具或供应商选择，以及对既有长期决定的改口，立即记录后再继续当前业务步骤；已有明确确认不再追加一次确认。普通单轮选择、草稿和未获准建议不记，也不把每个设计选项、图片批准或 finding 都当作长期决定。

新决定使用既有 `write`，改口使用原决定准确 id 的 `supersede`；JSON 字段、作用范围、序列化和 `read-active` 沿用下面的长期决定规则，不新增字段、命令或中间文件。每次即时写入尝试后读取有效快照，使用实际结果继续原业务步骤；写入或回读失败时报告实际错误和受影响的决定，不把失败或未确认结果说成已保存。这里不要求 `PLAN_FILE`、`PLAN_SNAPSHOT` 或产物已经保存，不输出 `Plan published successfully.`，也不跳转到 Handoff。

[Question Format](preamble/gen-ask-user-format.md) 已即时记录的同一决定不重复写；收尾不再汇总重写本轮决定。图片批准、Taste、设计系统发布、Plan 写回和 Learning 仍各自遵守原来的确认、写入与调用时机，决定日志不能代替这些业务产物。

时机对应 gstack `scripts/resolvers/preamble/generate-context-recovery.ts:43` 的 Cross-session decisions；该规则由 `scripts/resolvers/preamble.ts:103–104` 接入二级及以上前言。ParaX 继续使用自己的前言和既有占位、决定命令及用户确认边界，不复制上游恢复流程或 gbrain。

## Flow

```text
design-consultation、design-shotgun、design-html、design-review：
  入口展开即时规则 → 执行本 Skill 的业务步骤
  任一步出现决定
   ├─ 普通单轮选择、草稿、未确认或同一决定已由提问规则记录 → 不写，继续当前步骤
   └─ 用户明确确认长期决定 → 立即使用既有长期决定 JSON
        ├─ 新决定 → write
        └─ 改口 → supersede <准确原决定 id>
        → read-active
           ├─ 成功 → 消费真实结果，继续当前步骤
           └─ 写入或回读失败 → 报告真实错误与保存情况，继续当前步骤
  不等 Plan/设计产物发布，不声称 Plan 已发布，不在收尾重复记录

plan-review：
  已接受的 Plan 和严格的评审台账都发布后，写一条只属于当前分支的评审方向摘要：
  {"decision":"Plan review (<MODE>): <SCOPE_SUMMARY>","rationale":"<VERDICT>","alternatives_considered":"<APPROACH_SUMMARY>","scope":"branch","source":"skill","confidence":8}
  printf '%s' "$DECISION_JSON" | bun parax-decision.ts write
   └─ 失败 ─▶ 打印 “Decision Log write failed; the published Plan remains valid.” 和真实错误；不说已保存，不回滚、不阻止、不否定已发布的 Plan
  这是这次评审唯一的常规决定记录；普通发现、风险和任务留在各自的产出里

plan、plan-design-review、plan-eng-review、plan-case-review：
  Plan 发布并拿到严格的 PLAN_SNAPSHOT 后，只挑用户确认、会约束以后 Plan 或会话的决定；工程评审按本轮 Ledger 后、调用方工程摘要步骤后的顺序进入；不照抄 Plan 各节、备选、任务、风险、草稿选择或评审发现；
  没有达到长期标准的 ─▶ 不写
  每条：{"decision":...,"rationale":...,"alternatives_considered":...,"scope":"repo","source":"skill","confidence":8}
        只对当前分支 ─▶ scope:"branch"；只对某个 issue ─▶ scope:"issue" 并给 issue 值
        同一次 Bash 调用里把序列化后的字符串赋给 DECISION_JSON，然后 printf '%s' "$DECISION_JSON" | bun parax-decision.ts write
        替换一条有效决定 ─▶ printf '%s' "$DECISION_JSON" | bun parax-decision.ts supersede "<目标 id>"
  不写中间的语义文件；成功返回存下的事件 JSON
  写完所有条（或没有要写的）后：bun parax-decision.ts read-active
  写入失败 ─▶ 保留真实错误，原样打印两行：Plan published successfully. / Decision Log write failed: <真实错误>
     plan-design-review、plan-eng-review、plan-case-review ─▶ 报告错误和受影响的决定；结果不确定就明说；Plan 和评审记录仍然有效；继续 Dashboard、Review Report、Learning 和 Handoff
     plan ─▶ 带着已发布的 Plan 继续 Handoff；不说已保存，不否定 Plan
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 设计入口确认长期决定 | 在决定形成时立即记录，随后回到当前步骤 | 入口展开 `genCaptureDecisions` 的当前设计 Skill 分支；使用既有 write/supersede 和 read-active | 无 Plan、主产物尚未发布时也能记录；改口使用准确原 id；不延后至收尾 |
| 设计入口没有适用的新决定 | 不写，继续当前步骤 | 普通单轮选择、草稿、未确认决定及提问规则已记录的同一决定不重复进入 writer | 不强造决定，不把每次图片选择当成长期约束 |
| 设计入口写入或回读失败 | 报告真实错误和保存情况，继续当前步骤 | 既有命令的真实返回 | 不声称 Plan 已发布或失败记录已保存，不跳到 Handoff |
| plan-review | 写一条分支范围的评审方向摘要，失败不影响 Plan | `genCaptureDecisions("plan-review")`（`:12`） | `test/gen-capture-decisions.test.ts`：plan-review 的摘要和失败处理 |
| 没有长期决定（规划入口） | 不写，直接读有效快照 | `genCaptureDecisions(...)` | `test/gen-capture-decisions.test.ts`：没有就不写 |
| 新决定 | write | `parax-decision.ts write` | `test/gen-capture-decisions.test.ts`：三种作用范围和写入命令 |
| 替换决定 | supersede | `parax-decision.ts supersede` | `test/gen-capture-decisions.test.ts`：替换命令 |
| 写入失败（plan） | 打印两行，继续 Handoff | 同上 | `test/gen-capture-decisions.test.ts`：plan 的失败处理 |
| 写入失败（plan-design-review、plan-eng-review、plan-case-review） | 打印两行，报告并继续后续步骤 | 同上 | `test/gen-capture-decisions.test.ts`：plan-design-review 的失败处理 |

## Dependencies

`bin/parax-decision.ts write`、`supersede <id>`、`read-active`（scope 为 repo、branch、issue 之一，source 为 user、skill、agent 之一）。

## Tests

`test/gen-capture-decisions.test.ts`。覆盖四个设计 Skill 在入口得到即时规则、用户确认后立即记录、无 Plan 或未发布产物、新决定与改口、非长期决定和已由提问规则记录的同一决定不写、写入与回读失败不伪称 Plan 发布且返回当前步骤、收尾不重复写入；原有规划分支的发布前提、摘要和失败处理保持不变。
