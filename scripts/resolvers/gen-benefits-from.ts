/**
 * @fileoverview 构建缺少计划时的前置 Skill 提议规则
 */

/**
 * 生成计划消费阶段的前置 Skill 提议规则
 *
 * 由 autoplan、plan-eng-review 和 plan-case-review 在 Plan 选择返回 NO_PLAN 时消费
 * @param hostName 目标宿主名称
 * @returns 内联运行 Plan 或停止当前流程的提议规则
 */
export function genBenefitsFrom(hostName = "claude"): string {
    let ask = "AskUserQuestion";
    if (hostName === "codex") {
        ask = "request_user_input";
    } else if (hostName === "agy") {
        ask = "ask_question";
    }
    return `## Prerequisite Skill Offer

When the Plan selection above returns \`NO_PLAN\` — no candidate, or the default candidate does not
match the current goal — offer the prerequisite skill instead of stopping cold.
If the user says the selection is wrong, list the candidates instead. Preserve any error reading
an explicit or carried reference; do not treat it as \`NO_PLAN\`.

Say to the user via ${ask}:

> "No matching plan found. /parax-plan produces a structured problem statement,
> premise challenge, and explored alternatives — it gives this skill much
> sharper input to work with. Takes about 10 minutes. The plan is per-requirement,
> not per-product — it captures the thinking behind this specific change."

Options:
- A) Run /parax-plan now (recommended — we'll pick up the work right after)
- B) Stop for now — I'll create the plan myself and re-run this skill

Recommendation: A. If ${ask} is unavailable or the call fails, follow the fallback in the
preamble's AskUserQuestion Format. Once the question is resolved, follow the selected option below.

If they choose A:

Say: "Running /parax-plan inline. Once the plan is ready, I'll pick up the work
right where we left off."

Read \`\${PARAX_ROOT}/skills/plan/SKILL.md\` and follow it inline to
produce the plan — skip plan's Preamble block (already in your context) and
its Phase 6: Handoff section (that's /parax-plan's hand-off to its own next stage; you're
only borrowing /parax-plan here, so resume this skill's work instead).

If /parax-plan fails to load or does not return the exact reference to the Plan it published for this request,
explain what happened and stop the work that depends on that Plan.

Use the returned \`PLAN_FILE\` even if the accompanying snapshot is missing or incomplete.
Do not re-run default selection or list other Plans.
Continue the plan check above through its carried exact reference branch: run
\`read-published\` against that same \`PLAN_FILE\`. If the read succeeds, set \`PLAN_SNAPSHOT\` to
the complete returned object and continue this skill from the step after the
plan check above.

If they choose B: stop cleanly. "Once your plan is ready, re-run this skill."
Do not re-offer later in the session. If the plan check returns \`NO_PLAN\` again,
stop with "No matching plan found. Re-run this skill when the plan is ready."`;
}
