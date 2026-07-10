/**
 * @fileoverview 退出计划模式前的自检门(注入文本)。
 *
 * plan-review / plan-eng-review / codex 干完活要调 ExitPlanMode 交卷之前,必须过
 * 这道门:把刚写完的计划文件重新读一遍,确认评审报告真的立在文件末尾、表和裁决
 * 行齐全、末行的未决事项状态写对了、台账的写与读两步都真跑过。任何一条不过,
 * 先补活,不许交卷。门尾点破一个自欺的失败模式:把评审心得写成正文散文,就觉得
 * 评审做完了——正文散文不是报告,报告是文件末尾那个带表格的独立章节。
 *
 * 五条自检:①读回计划文件 ②末章标题必须是报告 ③报告里有表和裁决行
 * ④末行是未决状态(不加粗哨兵或加粗清单,加粗哨兵/末行之后还有东西/缺状态
 * 都算不过) ⑤台账写过且读过至少一次。没有计划文件时第 5 条自带短路,
 * 1-4 条本就无报告可查——分支上压根没有计划,无从查起。
 *
 * 消费方(模板写 {{EXIT_PLAN_MODE_GATE}},构建时替换):
 * - plan-review / plan-eng-review / codex
 *
 * token 名 EXIT_PLAN_MODE_GATE 读作"退出计划模式(ExitPlanMode)之前的那道门"。
 */

export function genExitPlanModeGate(): string {
    return `## EXIT PLAN MODE GATE (BLOCKING)

Before calling ExitPlanMode, run this self-check. If any item fails, do the
missing work — do NOT call ExitPlanMode:

1. Read the plan file with the Read tool (after your most recent write to it).
2. Confirm the LAST \`## \` heading in the file is \`## PARAX REVIEW REPORT\`.
   In-body prose that mentions "outside voice", "codex findings", or similar
   does NOT count — only the structured \`## PARAX REVIEW REPORT\` section
   satisfies this check.
3. Confirm the report has a Runs / Status / Findings table and a VERDICT line
   (CODEX / CROSS-MODEL absorbed if applicable).
4. Confirm the report's FINAL non-whitespace line is the unresolved-decisions
   status: the exact unbolded \`NO UNRESOLVED DECISIONS\`, or a bullet of a final
   \`**UNRESOLVED DECISIONS:**\` block. BLOCKING, no "if applicable" escape — a
   bolded sentinel, any trailing CODEX/CROSS-MODEL/VERDICT/prose, or a missing
   status each FAILS the gate.
5. If a plan file is in context for this skill invocation: confirm the ledger
   write (\`parax-review-log.ts write\`) was executed and
   \`parax-review-log.ts read <slug>\` was run at least once. If no plan file
   is in context (e.g. a consult against a diff with no plan), this check
   short-circuits — checks 1-4 already short-circuit when no plan file exists.

Failing this gate and calling ExitPlanMode anyway is a contract violation —
the user will see a plan whose review report is missing or stale, and will
(correctly) reject it. Self-deception failure mode to watch for: feeling
"done" after writing review prose into the plan body. The body prose is not
the report. The report is a separate, structured, table-bearing section that
must be the file's terminal heading.`;
}
