// sf-plan-questions.ts — 按 type 打印 plan 的拷问题 + 固定维度表(按需加载,省上下文)。
// 用法:bun sf-plan-questions.ts <feature|refactor|fix>
// 消费方契约:stdout = 该 type 的 Step 2 两问 + Step 3.1 维度表(markdown);非法 type → exit 1。
// 内容住这里而不烤进 SKILL.md:每次 plan 只用一个 type,烤三份等于每次白载 2/3。
// 流程规则(一次一问/🟡 不堵/Common Exit)仍在 SKILL.md——行为约束必须常驻,内容才按需取。

/** 一个 type 的全部提问材料(Step 2 拷问 + Step 3.1 固定维度)。 */
interface TypeQuestions {
  soul: string;       // Step 2 两问(含 🟢/🔴 判据与 BAD/GOOD 示范)
  dimensions: string; // Step 3.1 维度表(含红旗引语)
}

const QUESTIONS: Record<string, TypeQuestions> = {
  feature: {
    soul: `Q1: Is this requirement real or do you just think it should exist?
  🟢 Pass: can name the source (issue/user feedback/data) — "Operations reported
    manual export takes 2 hours daily"
  🔴 Red flag: "Feels like we should have it" / "Other products have it" / "Might need it someday"
  Example:
    BAD: "OK, let me plan that" → starts immediately
    GOOD: "Who asked for this? How do they work around it now?"

Q2: What happens if we don't do this?
  🟢 Pass: can name specific cost (time/money/complaints/outages)
  🔴 Red flag: "Nothing really, just want to improve it"
  Example:
    BAD: "It works without it, just want to complete the feature set"
    GOOD: "Every 'improvement' costs someone code, test, and debug cycles.
      Whose specific action does this save?"`,
    dimensions: `| # | Dimension | Red Flags |
|---|-----------|-----------|
| F3 | Wedge — what is the smallest version that pays off THIS WEEK? Push hard. | "it is only useful once ALL of it is done" |
| F4 | Evidence basis — documented source? prior art? or pure inference? | "should work" / "it is popular" |

Wedge follow-through (F3): counter ready when the user resists — "if the small
version has no value, the value is not thought through; it does not mean it must be big."
- User narrows → scope locks to the wedge. The cut-off part has NO record
  mechanism — say so plainly: it stays in your head; run /plan again when its time comes.
- User insists on full scope → fine, scope = everything; digestion happens at
  /split (groups + tasks), not by silently shrinking the plan.`,
  },
  fix: {
    soul: `Q1: What exactly is broken? (Proof, not assumption)
  🟢 Pass: concrete evidence — "log line at 2026-06-13T10:23: NullPointer at OrderService:142,
    reproduced with orderId=99999"
  🔴 Red flag: "I think / someone reported it might be broken" (no reproduction = guessing)
  Example:
    BAD: "Order export sometimes fails"
    GOOD: "10K-row export → 504 after 30s (prod log 06-10). Reproduced locally:
      1K rows ok, 5K rows 15s, 10K rows times out. Root cause: streaming not chunked."

Q2: Root cause — what exactly in the code produced this bug?
  🟢 Pass: codegraph trace from symptom to root line — pin file:line, explain mechanism
  🔴 Red flag: "probably a race condition / maybe null pointer" (didn't look at code)
  Example:
    BAD: "Looks like a timeout somewhere in the controller"
    GOOD: "codegraph trace: OrderExportController.export() → ExportService.build()
      loops all rows into single StringBuilder, no flush → O(n) memory → GC thrash
      → 30s timeout. Fix: stream in chunks of 1K."`,
    dimensions: `| # | Dimension | Red Flags |
|---|-----------|-----------|
| F3 | Confirmation — is this really a bug, or intended behaviour? Tested the spec? | "looks wrong" (didn't check what it's supposed to do) |
| F4 | Blast radius — what else touches the same code? Could the fix break callers? | "just change that one line" (didn't read callers) |`,
  },
  refactor: {
    soul: `Q1: What forces you to change this?
  🟢 Pass: specific incident — "Last time I added a field, 17 files changed,
    3 days, staging exploded once"
  🔴 Red flag: "Code is terrible" / "Doesn't follow best practices" / "Bad architecture"
  Example:
    BAD: "OK, let me see how to refactor" → no evidence asked
    GOOD: "Where exactly does it hurt? Last time this caused overtime or an outage?
      If it's just 'ugly to look at', not refactoring might be the better choice."

Q2: What must absolutely NOT change?
  🟢 Pass: lists external contracts + codegraph callers, confirms each:
    "Can this method signature change? Can this return type change?"
  🔴 Red flag: "Internal changes, won't affect externals" (almost certainly false)
  Example:
    BAD: "Refactoring won't affect anything outside"
    GOOD: "OrderService is called by 4 modules. Are all 4 maintained by you?
      If not, those interfaces cannot change. Agreed?"`,
    dimensions: `| # | Dimension | Red Flags |
|---|-----------|-----------|
| R3 | Wedge — which independent slice hurts most and pays off this week if cut first? | "refactor the whole project at once" |
| R4 | Verification — test suite coverage? manual regression checklist? | "equivalent transformation, cannot break" |

Wedge follow-through (R3): counter ready when the user resists — "if the small
version has no value, the value is not thought through; it does not mean it must be big."
- User narrows → scope locks to the wedge. The cut-off part has NO record
  mechanism — say so plainly: it stays in your head; run /plan again when its time comes.
- User insists on full scope → fine, scope = everything; digestion happens at
  /split (groups + tasks), not by silently shrinking the plan.`,
  },
};

function main(): void {
  const type = process.argv[2] ?? "";
  const q = QUESTIONS[type];
  if (!q) {
    process.stderr.write(`sf-plan-questions: illegal type "${type}" (feature|change|refactor)\n`);
    process.exit(1);
  }
  process.stdout.write(`## Step 2 questions (${type})\n\n${q.soul}\n\n## Step 3.1 fixed dimensions (${type})\n\n${q.dimensions}\n`);
}

if (import.meta.main) { main(); }
