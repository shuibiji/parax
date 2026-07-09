/**
 * @fileoverview 交卷前的自检门(注入文本),按 skill 出变体。
 *
 * plan-review / plan-eng-review 都在计划模式里跑,干完活要调 ExitPlanMode 交卷。
 * 交卷之前必须过这道门:把刚写完的计划文件重新读一遍,确认评审报告真的立在文件
 * 末尾、表和裁决行齐全、末行的未决事项状态写对了、台账那条记录也真写进去了。
 * 任何一条不过,先补活,不许交卷。门的末尾点破一个自欺的失败模式:把评审心得
 * 写成正文散文,就觉得评审做完了——正文散文不是报告,报告是文件末尾那个带表格
 * 的独立章节。
 *
 * 末行状态和台账两条按 skill 分开写,因为两本的产出本来就不同,合成一条"哪种都
 * 收"的并集反而会放水:plan-review 写成计数行、plan-eng-review 写成清单块,并集
 * 门都放行,可它们各自的产出规矩并不允许。
 * - plan-review 的末行:没有未决事项写一句不加粗的哨兵,有就换成一段清单,末条
 *   bullet 即文件末行。
 * - plan-eng-review 的末行:一句带数字的计数行(它跑在后面,报告里要连 plan-review
 *   的结果一起呈现,用数字汇总"这份计划还剩几个未决事项"比"有/没有"信息量大)。
 *
 * 没有计划文件时整道门短路:codex 的 consult 模式可能只对着一个 diff 提问,分支上
 * 压根没有计划,前四条无从查起。两本评审有前置检查兜底(没计划先补一份或停下),
 * 这个分支在它们身上不会触发,但门的文本对所有消费方成立。
 *
 * 台账那条只核验、不重写:记录是评审步骤自己写的,这道门再写一次就会追加出重复
 * 记录。写入命令只解析 JSON 就追加、不校验字段,所以必须读回来核对 type 和 commit,
 * 光看写入命令跑没跑过说明不了什么。
 *
 * 消费方(模板写 {{EXIT_PLAN_MODE_GATE}},构建时替换成对应变体):
 * - plan-review / plan-eng-review — 各自拿到自己那版第 4、5 条
 * 名册在 FINAL_LINE_BY_SKILL 里显式列全,不认识的 skill 名构建期直接报错,
 * 免得新消费方静默拿到别人的变体。
 *
 * token 名 EXIT_PLAN_MODE_GATE 读作"交卷(ExitPlanMode)之前的那道门"。
 */

/** plan-review 的末行状态:哨兵句或清单块,不认计数行。 */
const PLAN_REVIEW_FINAL_LINE = `4. Confirm the report's FINAL non-whitespace line is the unresolved-decisions
   status: the exact unbolded \`NO UNRESOLVED DECISIONS\`, or the last bullet of a
   final \`**UNRESOLVED DECISIONS:**\` block (when items were accepted under risk).
   BLOCKING, no "if applicable" escape — a bolded sentinel, a count line, any
   trailing VERDICT/prose after the status, or a missing status each FAILS the gate.`;

/** plan-eng-review 的末行状态:计数行,不认哨兵句或清单块。 */
const PLAN_ENG_REVIEW_FINAL_LINE = `4. Confirm the report's FINAL non-whitespace line is the \`<N> UNRESOLVED DECISIONS\`
   count line (0 if all resolved; >0 when items were accepted under risk).
   BLOCKING, no "if applicable" escape — a bare \`NO UNRESOLVED DECISIONS\` sentinel,
   any trailing VERDICT/prose after the count line, or a missing count line each
   FAILS the gate.`;

/**
 * 台账:核验那条记录已落盘,不在这里再写一次——写入是评审步骤自己的活,
 * 这道门只负责核验。写入命令只解析 JSON 就追加,不校验字段,所以光看
 * 写入命令跑没跑过说明不了什么,必须读回来核对。
 */
const LEDGER_CHECK = `5. Confirm the ledger record for this review is on disk. The review step above
   already wrote it — do NOT write a second record here. Run
   \`parax-review-log.ts read\` once and confirm the record is present (matching
   type and commit). If it is absent, the write silently failed: write it now,
   then read it back again. The write command only parses JSON and appends — it
   validates no fields — so an unverified write proves nothing. An unlogged
   review equals an un-run review.`;

/** 门发给谁,这里显式列全;不认识的 skill 名构建期就死,不静默发错变体。 */
const FINAL_LINE_BY_SKILL: Record<string, string> = {
    "plan-review": PLAN_REVIEW_FINAL_LINE,
    "plan-eng-review": PLAN_ENG_REVIEW_FINAL_LINE,
};

export function genExitPlanModeGate(skillName: string): string {
    const finalLine = FINAL_LINE_BY_SKILL[skillName];
    if (!finalLine) {
        throw new Error(
            `EXIT_PLAN_MODE_GATE has no final-line variant for skill "${skillName}" ` +
            `(known: ${Object.keys(FINAL_LINE_BY_SKILL).join(", ")})`,
        );
    }
    return `## EXIT PLAN MODE GATE (BLOCKING)

Before calling ExitPlanMode, run this self-check. If any item fails, do the
missing work — do NOT call ExitPlanMode. If no plan file is in context for this
invocation (e.g. a consult against a diff with no plan), every check below
short-circuits — there is no report to verify:

1. Read the plan file with the Read tool (after your most recent write to it).
2. Confirm the LAST \`## \` heading in the file is \`## PARAX REVIEW REPORT\`.
   In-body prose that mentions the review does NOT count — only the structured
   \`## PARAX REVIEW REPORT\` section satisfies this check.
3. Confirm the report has a \`Review | Status | Findings\` table and a VERDICT line.
${finalLine}
${LEDGER_CHECK}

Failing this gate and calling ExitPlanMode anyway is a contract violation —
the user will see a plan whose review report is missing or stale, and will
(correctly) reject it. Self-deception failure mode to watch for: feeling
"done" after writing review prose into the plan body. The body prose is not
the report. The report is a separate, structured, table-bearing section that
must be the file's terminal heading.`;
}
