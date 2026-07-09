/**
 * @fileoverview 退出计划模式前的自检门(注入文本)。
 *
 * plan-review / plan-eng-review 干完活要调 ExitPlanMode 交卷之前,必须过这道门:
 * 把刚写完的计划文件重新读一遍,确认评审报告真的立在文件末尾、表和裁决行齐全、
 * 末行的未决事项状态写对了、台账那条记录也真写进去了。任何一条不过,先补活,
 * 不许交卷。门尾点破一个自欺的失败模式:把评审心得写成正文散文,就觉得评审
 * 做完了——正文散文不是报告,报告是文件末尾那个带表格的独立章节。
 *
 * 五条自检:①读回计划文件 ②末章标题必须是报告 ③报告里有六列表和裁决行
 * ④末行是未决状态(不加粗哨兵或加粗清单,加粗哨兵/末行之后还有东西/缺状态
 * 都算不过) ⑤台账记录存在且读回核对过。没有计划文件时整道门短路——分支上
 * 压根没有计划,无从查起。
 *
 * 报告已统一从台账重画,末行只有一种形态,不再按 skill 出变体。
 *
 * 消费方(模板写 {{EXIT_PLAN_MODE_GATE}},构建时替换):
 * - plan-review / plan-eng-review — 当前
 * 参照实现的消费方还包含 codex;我们的 codex 尚未接入(缺少 preamble-tier 和
 * 计划模式身份),接入后加入此名单。
 *
 * token 名 EXIT_PLAN_MODE_GATE 读作"退出计划模式(ExitPlanMode)之前的那道门"。
 */

export function genExitPlanModeGate(): string {
    return `## EXIT PLAN MODE GATE (BLOCKING)

Before calling ExitPlanMode, run this self-check. If any item fails, do the
missing work — do NOT call ExitPlanMode. If no plan file is in context for this
invocation (e.g. a consult against a diff with no plan), every check below
short-circuits — there is no report to verify:

1. Read the plan file with the Read tool (after your most recent write to it).
2. Confirm the LAST \`## \` heading in the file is \`## PARAX REVIEW REPORT\`.
   In-body prose that mentions the review does NOT count — only the structured
   \`## PARAX REVIEW REPORT\` section satisfies this check.
3. Confirm the report has a \`Review | Trigger | Why | Runs | Status | Findings\`
   table and a VERDICT line.
4. Confirm the report's FINAL non-whitespace line is the unresolved-decisions
   status: the exact unbolded \`NO UNRESOLVED DECISIONS\`, or the last bullet of a
   final \`**UNRESOLVED DECISIONS:**\` block (when items were accepted under risk).
   BLOCKING, no "if applicable" escape — a bolded sentinel, any trailing
   VERDICT/prose after the status, or a missing status each FAILS the gate.
5. Confirm the ledger record for this review is on disk. The review step above
   already wrote it — do NOT write a second record here. Run
   \`parax-review-log.ts read\` once and confirm the record is present (matching
   type and commit). If it is absent, the write silently failed: write it now,
   then read it back again. The write command only parses JSON and appends — it
   validates no fields — so an unverified write proves nothing. An unlogged
   review equals an un-run review.

Failing this gate and calling ExitPlanMode anyway is a contract violation —
the user will see a plan whose review report is missing or stale, and will
(correctly) reject it. Self-deception failure mode to watch for: feeling
"done" after writing review prose into the plan body. The body prose is not
the report. The report is a separate, structured, table-bearing section that
must be the file's terminal heading.`;
}
