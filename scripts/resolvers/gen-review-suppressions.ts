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
  and when to upgrade. First verify it with \`bun "\${PARAX_ROOT}/bin/parax-decision.ts" read-active\`:
  when that id is an active decision, the gap is acknowledged debt, not a completeness gap, and
  the simplification check honors it too. When the id is missing or no longer active, report the
  gap normally and point out that the marker has no matching decision.
  If the command fails, report its actual error and state that the marker is unverified.
  Do not treat a read failure as a missing or inactive decision, or grant the verified-shortcut
  suppression.

Each item above carries its own condition ("harmless", "already covers", "cannot occur").
When an instance fails that condition — the redundancy hides a real bug, the edge case IS
reachable on some path — it is not a suppression: report it, and say what makes this
instance different.`;
}
