# gen-capture-decisions

`scripts/resolvers/gen-capture-decisions.ts`

## Purpose

`{{CAPTURE_DECISIONS}}`，由 plan、plan-review、plan-design-review 使用：Plan 发布之后，把用户确认的长期决定写进决定日志。plan-review 用自己的一种写法。

## Flow

```text
plan-review：
  已接受的 Plan 和严格的评审台账都发布后，写一条只属于当前分支的评审方向摘要：
  {"decision":"Plan review (<MODE>): <SCOPE_SUMMARY>","rationale":"<VERDICT>","alternatives_considered":"<APPROACH_SUMMARY>","scope":"branch","source":"skill","confidence":8}
  printf '%s' "$DECISION_JSON" | bun parax-decision.ts write
   └─ 失败 ─▶ 打印 “Decision Log write failed; the published Plan remains valid.” 和真实错误；不说已保存，不回滚、不阻止、不否定已发布的 Plan
  这是这次评审唯一的常规决定记录；普通发现、风险和任务留在各自的产出里

plan、plan-design-review：
  Plan 发布并拿到严格的 PLAN_SNAPSHOT 后，只挑用户确认、会约束以后 Plan 或会话的决定；不照抄 Plan 各节、备选、任务、风险、草稿选择或评审发现；
  没有达到长期标准的 ─▶ 不写
  每条：{"decision":...,"rationale":...,"alternatives_considered":...,"scope":"repo","source":"skill","confidence":8}
        只对当前分支 ─▶ scope:"branch"；只对某个 issue ─▶ scope:"issue" 并给 issue 值
        同一次 Bash 调用里把序列化后的字符串赋给 DECISION_JSON，然后 printf '%s' "$DECISION_JSON" | bun parax-decision.ts write
        替换一条有效决定 ─▶ printf '%s' "$DECISION_JSON" | bun parax-decision.ts supersede "<目标 id>"
  不写中间的语义文件；成功返回存下的事件 JSON
  写完所有条（或没有要写的）后：bun parax-decision.ts read-active
  写入失败 ─▶ 保留真实错误，原样打印两行：Plan published successfully. / Decision Log write failed: <真实错误>
     plan-design-review ─▶ 报告错误和受影响的决定；结果不确定就明说；Plan 和评审记录仍然有效；继续 Dashboard、Review Report、Learning 和 Handoff
     plan ─▶ 带着已发布的 Plan 继续 Handoff；不说已保存，不否定 Plan
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| plan-review | 写一条分支范围的评审方向摘要，失败不影响 Plan | `genCaptureDecisions("plan-review")`（`:12`） | `test/gen-capture-decisions.test.ts`：plan-review 的摘要和失败处理 |
| 没有长期决定 | 不写，直接读有效快照 | `genCaptureDecisions(...)` | `test/gen-capture-decisions.test.ts`：没有就不写 |
| 新决定 | write | `parax-decision.ts write` | `test/gen-capture-decisions.test.ts`：三种作用范围和写入命令 |
| 替换决定 | supersede | `parax-decision.ts supersede` | `test/gen-capture-decisions.test.ts`：替换命令 |
| 写入失败（plan） | 打印两行，继续 Handoff | 同上 | `test/gen-capture-decisions.test.ts`：plan 的失败处理 |
| 写入失败（plan-design-review） | 打印两行，报告并继续后续步骤 | 同上 | `test/gen-capture-decisions.test.ts`：plan-design-review 的失败处理 |

## Dependencies

`bin/parax-decision.ts write`、`supersede <id>`、`read-active`（scope 为 repo、branch、issue 之一，source 为 user、skill、agent 之一）。

## Tests

`test/gen-capture-decisions.test.ts`。
