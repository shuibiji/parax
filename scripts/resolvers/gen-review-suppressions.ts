/**
 * @fileoverview 构建代码评审前的无效发现抑制规则
 */

/**
 * 生成评审阶段的无效发现抑制规则
 *
 * 由以下 Skills 在产生评审发现前消费
 * - review
 * - ship
 * implement 不带此规则因为它产出代码而不产出评审发现
 * @returns 无效发现的识别与排除规则
 */
export function genReviewSuppressions(): string {
    return `**Suppressions — these are NOT findings. Do not report them.**

Every finding spends the user's attention, and findings drive the verdict — reporting a
harmless pattern can turn a clean diff into a blocked one. Do not raise:

- **Redundancy that is harmless and aids readability** — a check technically implied by
  another one, kept because it makes the intent obvious at the call site.
- **"Add a comment explaining why this threshold/constant was chosen."** Thresholds move
  during tuning and the comment rots behind them.
- **"This assertion could be tighter"** when the assertion already covers the behaviour
  under test.
- **Consistency-only changes** — rewriting something purely to match how a neighbouring
  construct is written, with no behavioural difference.
- **"Doesn't handle edge case X"** when the input is constrained such that X cannot occur
  on any reachable path.
- **"This test exercises several guards at once."** A test does not have to isolate every
  guard to be a good test.
- **Thresholds tuned from actual evaluation results** — such as an issue cap or a minimum
  score. Do not report a threshold just because it was adjusted.
- **Harmless no-ops** — a filter over a value that can never be present, a guard that can
  never fire, where removing it changes nothing observable.
- **Anything the diff already addresses.** Read the FULL diff before writing a finding: a
  fix later in the same diff means there was never a finding.
- **An accepted shortcut marked \`parax-shortcut(<decision id>)\`** that names how far it goes
  and when to upgrade. Reuse the full \`parax-decision.ts read-active\` result for this project from the current review
  (the five-entry Context Recovery list is only a preview). Otherwise run \`bun "\${PARAX_ROOT}/bin/parax-decision.ts" read-active\`.
  Report stderr diagnostics even on success, and use the returned JSON array. If the read fails, report the error
  and leave the marker unverified; assess the gap on independent evidence and continue the review.
  Honor the marker only if the exact ID matches an active decision with \`scope=repo\` and \`source=user\`
  whose rationale covers this gap, including its stated limit and upgrade trigger. The simplification check follows the same rule.
  If the change or requirement shows that the agreed upgrade trigger has occurred, review the gap normally.
  If the ID is missing or inactive, flag the unmatched marker and review the gap normally.
  If the scope, source, or choice differs, explain the mismatch and review the gap normally.

Each item above carries its own condition ("harmless", "already covers", "cannot occur").
When an instance fails that condition — the redundancy hides a real bug, the edge case IS
reachable on some path — it is not a suppression: report it, and say what makes this
instance different.`;
}
