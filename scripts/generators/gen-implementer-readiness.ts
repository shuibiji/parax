/**
 * @fileoverview 实现者就绪检查 resolver——注入到 eng-review 技术审之前。
 * 派一个独立子代理(无对话上下文,只看计划文档)只问两件 plan-review 不管的事:
 * 给实现者够不够清楚、技术上做不做得成。需求质量(完整/一致/范围)归 plan-review,这里不重复审。
 */
export function genImplementerReadiness(): string {
  return `## Step 1 — Implementer Readiness Check

Dispatch an independent reviewer subagent via the Agent tool. It has fresh context and sees only
the plan.md — not the brainstorming conversation. This is the engineering lens that
plan-review does not cover: not "is the requirement good?" (plan-review owns completeness,
consistency, scope, wording) but "can a developer build it from here?"

### Two questions only

1. **Clarity for the implementer** — Could an engineer start coding from this plan without
   stopping to ask what something means? Name any spot where they would have to guess intent,
   an interface, an error behaviour, or a data shape.
2. **Feasibility** — Can this actually be built with the stated approach against the current
   codebase, or is there hidden complexity / a wrong assumption that breaks the approach?

Do NOT re-audit completeness, consistency, or scope — plan-review already did, and a second pass
on the same dimensions invents findings where none exist.

### Subagent output

A readiness verdict (ready / not-ready) plus, when not ready, a numbered list — each item with
its question (clarity or feasibility), a concrete description, and what the plan would need to
become buildable.

### What to do with the findings

plan.md is the living design doc — edit it directly to fix clarity or feasibility gaps.
A genuine design hole is also fixed in plan.md directly, not routed elsewhere. Fix the
problem, update the REVIEW REPORT, and continue.

If the subagent fails, times out, or is unavailable — skip this check, tell the user "Implementer
readiness check unavailable — proceeding to the technical review", and continue. It is a quality
bonus, not a gate.

If the subagent fails, times out, or is unavailable — skip this check, tell the user "Implementer
readiness check unavailable — proceeding to the technical review", and continue. It is a quality
bonus, not a gate.

### When dispatched by /autoplan

Skip this standalone step — autoplan runs plan-review immediately before, and the
clarity/feasibility lens is folded into the technical dimensions there.`;
}
