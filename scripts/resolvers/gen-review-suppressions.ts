/**
 * @fileoverview 噪音抑制条:哪些东西不算发现,不要报。
 *
 * 评审报出来的每一条都在花用户的注意力,而且发现会驱动裁决——把无害的写法报成
 * 问题,能把一份干净的 diff 判成打回。这段列出常见的假问题:技术上冗余但更好读的
 * 检查、"给这个阈值加个注释"、"这个断言可以更严"、纯为对齐邻近写法的改动、不可
 * 达的边界情形、一个测试同时验了几个守卫、无害的空操作,以及最常犯的一条——
 * diff 后面已经改掉的东西还去报。
 *
 * 每条都带成立条件(冗余"无害且更好读"、断言"已覆盖被测行为"、边界"输入受限
 * 到不可达"),所以它不是无条件禁言:某一处的冗余真藏着 bug、那个边界真的可达,
 * 它就不再属于这里,照报,但要说清这一处凭什么不一样。
 *
 * 必须排在任何一遍审查之前——规则晚于发现产出就等于没有。
 *
 * 消费方(模板写 {{REVIEW_SUPPRESSIONS}},构建时替换):
 * - review — 排在 Step 2 审计的自检清单之后、2.1 之前
 * - ship   — 排在第 9 步读完共用清单之后、两遍审查之前
 * 写码侧(implement)不带:它产出代码,不产出发现,无从抑制。
 *
 * ## 少的那一条是**故意不要**的
 *
 * 参照实现的抑制清单比这里多一条:「实测调出来的评估阈值一直在变,别报」。
 *
 * 本仓的同类数字是**守卫上限**(体积比、目录 token 上限、信心档位、覆盖棘轮),
 * 而 `test/helpers/parity-baseline.ts:35` 明写「禁止的是调高上限让它过」。
 * 收了那一条,等于让评审对「有人悄悄把守卫调松」闭嘴 ——
 * 那正是这些上限存在的理由。
 *
 * 下一个做对照的人看到「那边 9 条这边 8 条」时,不要来补齐。
 * 守卫在 `test/review-noise-floor.test.ts` 那组同名断言里。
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
- **Harmless no-ops** — a filter over a value that can never be present, a guard that can
  never fire, where removing it changes nothing observable.
- **Anything the diff already addresses.** Read the FULL diff before writing a finding: a
  fix later in the same diff means there was never a finding.

Each item above carries its own condition ("harmless", "already covers", "cannot occur").
When an instance fails that condition — the redundancy hides a real bug, the edge case IS
reachable on some path — it is not a suppression: report it, and say what makes this
instance different.`;
}
