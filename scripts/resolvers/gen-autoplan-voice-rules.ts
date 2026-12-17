/**
 * @fileoverview 构建 Autoplan 各阶段的独立复核和决策片段
 */

import type {BuildContext} from ".";
import {
    genPlanningVoicePass,
    genPlanningVoicePreflight,
} from "./gen-planning-voice-protocol.ts";

// 用户既定方向只在最终接受后改变
const DIRECTION_CHANGE = `A change to the user's stated direction is only a recommendation until the user
accepts it at the final gate; retain the original requirement meanwhile`;

// 各宿主共用的决策分类开头
const CLASSIFICATION_HEAD = `## Decision Classification

Every decision is classified:

**Mechanical** — one clearly right answer. Auto-decide silently.
Examples: keep required evidence, reduce scope on a complete plan (always no).

**Taste** — reasonable people could disagree. When the user's stated direction stays unchanged,
auto-decide with a recommendation and surface it at the final gate. ${DIRECTION_CHANGE}. Three natural sources:
1. **Close approaches** — top two are both viable with different tradeoffs.
2. **Borderline scope** — in blast radius but 3-5 files, or ambiguous radius.`;

// 各宿主共用的最终业务批准关口
const IMPORTANT_GATES = `- **One final business approval gate:** retain disputed premises and every User Challenge
  for the final gate. Do not add a premise-confirmation stop mid-run. Every other business question raised by
  a loaded Skill follows the three-way classification. If adopting a design image preserves the user's stated
  direction, auto-decide its approval as Taste and show it at the final gate. If it would change that direction,
  apply the user-challenge trigger and keep the original requirement until the user accepts the change at the final gate. Privacy and authorization for actual external actions
  follow their owning public permission rules, not this automatic business classification.`;

/**
 * 拼出各宿主共用的阶段产物检查清单
 * @param planReviewTable Plan Review 结果表的检查项
 * @param designReviewTable 设计复核结果表的检查项
 * @param engReviewTable 工程评审结果表的检查项
 * @returns 完整检查清单
 */
function verificationChecklist(planReviewTable: string, designReviewTable: string, engReviewTable: string): string {
    return `- [ ] plan-review: verify the premise assessment and findings from the eleven checks. For each applicable check with no findings, verify that the review explains what it examined and why it flagged nothing.
- [ ] plan-review: NOT-in-scope + What-already-exists written
${planReviewTable}
- [ ] plan-design-review: if there is UI scope, verify the seven applicable checks and the actual visual status. Check the references and notes for adopted images. An image that would change the user's stated direction stays a proposal until the user accepts it at the final gate. If the result is text-only or unavailable, state the limitation. For no UI scope, record the skip.
${designReviewTable}
- [ ] plan-case-review: verify the complete saved and reviewed CASE at its exact \`CASE_FILE\` reference, its coverage of the current Plan and any applicable visual associations
${engReviewTable}
- [ ] plan-eng-review: NOT-in-scope + What-already-exists written; actual Tests checklist path retained
- [ ] final Plan, CASE, any approved images, applicable phase tasks and checklist agree`;
}

/**
 * 拼出各宿主共用的最终汇总骨架
 * @param planReviewScore Plan Review 的评分行
 * @param designReviewScore 设计复核的结果行
 * @param engReviewScore 工程评审的评分行
 * @returns 完整最终汇总骨架
 */
function finalSummary(planReviewScore: string, designReviewScore: string, engReviewScore: string): string {
    return `### Decisions: N total (M mechanical · K taste · J user challenges)

### User Challenges  (proposed changes to your stated direction)
<per challenge: You said … / Recommendation and actual sources … / Why … / Might be missing … / Cost if wrong …>

### Your Choices  (taste decisions)
<per taste: Give the recommendation and reason. If another viable option was found, describe its downstream impact. Otherwise, mention any known limitation of the original approach.>

### Auto-Decided: A decisions

### Review Scores
${planReviewScore}
- plan-design-review: If there was no UI scope, report only that the design phase was skipped. Otherwise: <summary> · visual status <actual outcome> · ${designReviewScore}
- plan-case-review: <summary> · CASE <exact reference of the saved and reviewed CASE> · actual review source and limits
${engReviewScore}`;
}

// 各宿主共用的 Autoplan 决策和复核片段
const FRAGMENTS: Record<string, string> = {
    classification: `${CLASSIFICATION_HEAD}
3. **External disagreements** — the external reviewer recommends differently and has a valid point.

**User Challenge** — a proposed change to the user's stated direction (merge, split, add,
remove a premise/scope/approach the user specified) that meets the user-challenge trigger: both
voices recommend it. If only one voice recommends that change, it is a Taste decision instead. A User
Challenge is qualitatively different from a taste decision and is NEVER auto-decided. It goes
to the final gate with richer context:
- **What the user said** (their original direction)
- **What is recommended** (the change), **which usable source supports it**, and **why**
- **What we might be missing** (explicit blind-spot acknowledgment)
- **If we're wrong, the cost is** (downside of changing a correct direction)

The user's original direction is the default. The voices must make the case for
change, not the other way around.

**Exception:** If both voices flag the change as a security or feasibility risk
(not a preference), the final-gate framing says so explicitly: "Both voices
believe this is a security/feasibility risk, not just a preference."`,
    "phase-order": "Intake → outside-voice preflight → plan-review → conditional plan-design-review → plan-case-review → plan-eng-review → Final Gate",
    "user-challenge-trigger": `when both voices recommend the same change to the user's stated direction; if only one voice recommends that change, it is a Taste decision. ${DIRECTION_CHANGE}`,
    "eng-architecture-override": `- Architecture: explicit over clever (P5); the external reviewer disagrees with a valid reason without changing
  the user's direction → TASTE; if both voices recommend the same change to the user's stated direction → USER CHALLENGE;
  if only one voice recommends that change → TASTE. ${DIRECTION_CHANGE}.`,
    "outside-skip": `Skip \`## Phase 5: Outside Voice\` in standalone plan-review and \`## Outside Voice — Independent Challenge\` in standalone plan-eng-review.
Autoplan runs its own outside review in each phase — use only the results available in that phase.
For plan-design-review, use the existing Design Runtime entry's Autoplan branch with the parent preflight and preceding requirement findings instead of the standalone parallel review. Keep plan-case-review on its own review path.`,
    verification: verificationChecklist(
        "- [ ] plan-review: verify the actual outside-review source, any usable feedback and any limitations; verify the consensus table only if both voices were usable",
        "- [ ] plan-design-review when applicable: seven-check scorecard with actual source and degradation",
        "- [ ] plan-eng-review: verify the architecture findings, test-gap decisions, actual outside-review source, any usable feedback and any limitations; verify the consensus table only if both voices were usable",
    ),
    "final-summary": finalSummary(
        "- plan-review: <summary> · Outside review: <actual source and any limitation; summarize only usable opinions> · consensus <X/5 confirmed with both voices, otherwise N/A>",
        "design scorecard <actual results> · source <actual source> · limits <actual limits>",
        "- plan-eng-review: <summary> · Outside review: <actual source and any limitation; summarize only usable opinions> · consensus <X/6 confirmed with both voices, otherwise N/A>",
    ),
    "important-gates": IMPORTANT_GATES,
};

/**
 * 生成 Autoplan 规划复核阶段的宿主片段
 * @param ctx 构建上下文
 * @param fragment 片段名称
 * @returns 规划复核片段或空值
 */
function planningFragment(ctx: BuildContext, fragment: string): string | undefined {
    if (fragment === "audit") {
        return `### Dual-voice audit values for final publication

Do not publish separate voice rows. Fill the fixed \`planReviewVoice\` and
\`engineeringReviewVoice\` objects in \`AUTOPLAN_REVIEW_INPUT\` from the completed phase results.
Set \`status\` to that phase's real verdict (\`clean\` or \`issues_found\`) and \`source\` to the
actual outside-review source (\`<agent>+subagent\`, \`<agent>-only\`, \`subagent-only\`, or \`unavailable\`).
Include \`host: ${ctx.hostName ?? "claude"}\` and \`agent: <agent>\` in each object. Fill \`<agent>\` from Phase 0.5 \`preflight.agent\`; omit the field if no receipt exists. Use the two counts returned for that phase; both are zero when fewer than two voices were usable. The single
\`write-autoplan\` transaction validates and publishes both voice records with the review records.`;
    }
    if (fragment === "setup") {
        const reviewMode = `The inline plan-review and plan-eng-review phases complete their preliminary investigation,
then use the same blind-subagent/contextual-external participants before their main checks, byte-identical common-base block,
fixed context asymmetry, ordering, and degradation behavior. Run the preflight once and reuse its
result in all applicable phases, including the existing Design Runtime entry's Autoplan branch,
and the existing Case review protocol. After visual work and before the seven design checks, pass
preceding requirement findings only to the contextual external reviewer through that design entry; its blind review
receives the complete current Plan without preceding summaries. Retain the actual design scorecard,
source, and degradation for verification and the final summary.`;
        return `## Phase 0.5 — Planning outside-voice preflight

${reviewMode}

Case uses its existing review protocol after actual CASE preparation, save checks, and counter-evidence,
before the complete behavioral primary review. When contextual review runs, include only preparation observations,
actual decisions, and open questions already available at that point, not invented primary conclusions.
Keep the full primary review even if either voice fails.

${genPlanningVoicePreflight(ctx)}`;
    }

    if (fragment === "plan-review") {
        const decisionRule = `When both voices recommend the same change to the user's stated direction → USER CHALLENGE, never auto-decided.
This includes merging, splitting, adding, or removing a premise, scope item, or approach. If only one voice
recommends that change, it is a Taste decision: the user's original direction stays the default and
the change is shown at the final gate.`;
        return `Run after premise, alternatives and scope investigation, before the eleven checks.
Use the latest revision and only findings actually available now.

${genPlanningVoicePass(ctx, "plan-review")}

${decisionRule}
${DIRECTION_CHANGE}.

**Required Plan Review outputs:** premise result · eleven-check findings · seven-column failure modes in the Plan when present
(omit the seven-column failure modes section when there are no entries) · auto-decision list retained for the final gate · NOT-in-scope · What-already-exists · actual outside-review source and any limitation; consensus table only with two usable opinions.`;
    }

    if (fragment === "eng-review") {
        const decisionRule = `When both voices recommend the same change to the user's stated direction → USER CHALLENGE, never auto-decided.
If only one voice recommends that change, it is a Taste decision: the user's original direction stays the
default and the change is shown at the final gate.`;
        return `Run after Scope Challenge, before Architecture, Code Quality, Tests and Performance.
Use the latest Plan revision and the exact CASE saved, read back, and reviewed in the preceding phase.
If that CASE is missing, pause the engineering and publication steps that depend on it.

${genPlanningVoicePass(ctx, "plan-eng-review")}

${decisionRule}
${DIRECTION_CHANGE}.

**Required Engineering outputs:** architecture findings written to the plan body · auto-decision list retained for
the final gate · data flow · five-column failure modes for new code paths
(omit the five-column failure modes section when there are no new code paths) · test-gap decisions and actual Tests checklist · NOT-in-scope · What-already-exists ·
actual outside-review source and any limitation; consensus table only with two usable opinions.`;
    }

    return undefined;
}

/**
 * 生成 Autoplan 规划编排阶段的指定规则片段
 *
 * 由 autoplan Skill 在分类复核验证汇总和审计步骤消费
 * @param ctx 构建上下文
 * @param fragment 片段名称
 * @returns 当前宿主的规则片段
 */
export function genAutoplanVoiceRules(ctx: BuildContext, fragment?: string): string {
    if (!fragment) {
        throw new Error("AUTOPLAN_VOICE_RULES requires a fragment name");
    }
    const planning = planningFragment(ctx, fragment);
    if (planning !== undefined) {
        return planning;
    }
    // 只查片段表自己的名字，防止原型链名字被当作合法片段
    const value = Object.hasOwn(FRAGMENTS, fragment) ? FRAGMENTS[fragment] : undefined;
    if (value === undefined) {
        throw new Error(`unknown AUTOPLAN_VOICE_RULES fragment "${fragment}"`);
    }
    return value;
}
