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
accepts it at the final gate; retain the original requirement meanwhile.`;

// 两个宿主共用的决策分类开头
const CLASSIFICATION_HEAD = `## Decision Classification

Every auto-decision is classified:

**Mechanical** — one clearly right answer. Auto-decide silently.
Examples: keep required evidence, reduce scope on a complete plan (always no).

**Taste** — reasonable people could disagree. When the user's stated direction stays unchanged,
auto-decide with a recommendation and surface it at the final gate. ${DIRECTION_CHANGE} Three natural sources:
1. **Close approaches** — top two are both viable with different tradeoffs.
2. **Borderline scope** — in blast radius but 3-5 files, or ambiguous radius.`;

// 两个宿主共用的最终业务批准关口
const IMPORTANT_GATES = `- **One final business approval gate:** retain disputed premises and every User Challenge
  for the final gate. Do not add a premise-confirmation stop mid-run. Every other business question raised by
  a loaded Skill follows the three-way classification. If adopting a design image preserves the user's stated
  direction, auto-decide its approval as Taste and show it at the final gate. If it would change that direction,
  apply the user-challenge trigger and keep the original requirement until the user accepts the change at the final gate. Privacy and authorization for actual external actions
  follow their owning public permission rules, not this automatic business classification.`;

/**
 * 拼出两个宿主共用的阶段产物检查清单
 * @param planReviewTable Plan Review 结果表的检查项
 * @param designReviewTable 设计复核结果表的检查项
 * @param engReviewTable 工程评审结果表的检查项
 * @param caseReviewNote 当前宿主需要核对的 Case 复核来源说明
 * @returns 完整检查清单
 */
function verificationChecklist(planReviewTable: string, designReviewTable: string, engReviewTable: string, caseReviewNote = ""): string {
    return `- [ ] plan-review: verify the premise assessment and findings from the eleven checks. For each applicable check with no findings, verify that the review explains what it examined and why it flagged nothing.
- [ ] plan-review: NOT-in-scope + What-already-exists written
${planReviewTable}
- [ ] plan-design-review: if there is UI scope, verify the seven applicable checks and the actual visual status. Check the references and notes for adopted images. An image that would change the user's stated direction stays a proposal until the user accepts it at the final gate. If the result is text-only or unavailable, state the limitation. For no UI scope, record the skip.
${designReviewTable}
- [ ] plan-case-review: complete CASE candidate, current Plan coverage and any applicable visual associations${caseReviewNote}
${engReviewTable}
- [ ] plan-eng-review: NOT-in-scope + What-already-exists written; actual Tests checklist path retained
- [ ] final Plan, CASE, any approved images, applicable phase tasks and checklist agree`;
}

/**
 * 拼出两个宿主共用的最终汇总骨架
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
- plan-case-review: <summary> · CASE <exact candidate> · actual review source and limits
${engReviewScore}`;
}

// Claude 宿主使用的 Autoplan 决策和复核片段
const CLAUDE_FRAGMENTS: Record<string, string> = {
    classification: `${CLASSIFICATION_HEAD}
3. **Codex disagreements** — codex recommends differently and has a valid point.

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
    "eng-architecture-override": `- Architecture: explicit over clever (P5); codex disagrees with a valid reason without changing
  the user's direction → TASTE; if both voices recommend the same change to the user's stated direction → USER CHALLENGE;
  if only one voice recommends that change → TASTE. ${DIRECTION_CHANGE}`,
    "outside-skip": `   - the "## Outside Voice" section of plan-review and plan-eng-review (you run your OWN dual
     voices per phase below and use only the results actually usable in that phase — running the
     review's too would double the codex + subagent calls); plan-design-review uses the existing
     Design Runtime entry's Autoplan branch with the parent preflight and preceding requirement findings,
     instead of standalone PDR's parallel review; plan-case-review keeps its own review path`,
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
    audit: `### Dual-voice audit values for final publication

Do not publish separate voice rows. Fill the fixed \`planReviewVoice\` and
\`engineeringReviewVoice\` objects in \`AUTOPLAN_REVIEW_INPUT\` from the completed phase results.
Set \`status\` to that phase's real verdict (\`clean\` or \`issues_found\`) and \`source\` to the
actual outside-review source (\`codex+subagent\`, \`codex-only\`, \`subagent-only\`, or \`unavailable\`).
Use the two counts returned for that phase; both are zero when fewer than two voices were usable. The single
\`write-autoplan\` transaction validates and publishes both voice records with the review records.`,
    "important-gates": IMPORTANT_GATES,
};

// Codex 宿主使用的 Autoplan 决策和复核片段
const CODEX_FRAGMENTS: Record<string, string> = {
    classification: `${CLASSIFICATION_HEAD}
3. **Host uncertainty** — the single-host review has a plausible concern but no independent corroboration.

**User Challenge** — a proposed change to the user's stated direction (merge, split, add,
remove a premise/scope/approach the user specified) that meets the user-challenge trigger. It is
NEVER auto-decided and goes to the final gate with richer context:
- **What the user said** (their original direction)
- **What is recommended** (the change), **which source supports it**, and **why**
- **What the review might be missing** (explicit blind-spot acknowledgment)
- **If the review is wrong, the cost is** (downside of changing a correct direction)

On this host only the single-host review runs, so its recommendation to change the user's
direction does not meet the trigger and is a Taste decision instead.

The user's original direction is the default. The single-host review must make the case
for change, not the other way around.

**Exception:** If the host review flags the change as a security or feasibility risk
(not a preference), the final-gate framing says so explicitly. The user still decides.`,
    "phase-order": "Intake → cross-model availability → plan-review → conditional plan-design-review → plan-case-review → plan-eng-review → Final Gate",
    "user-challenge-trigger": `when both voices recommend the same change to the user's stated direction; this host has only the single-host review, so its recommendation to change direction is handled as a Taste decision. ${DIRECTION_CHANGE}`,
    "eng-architecture-override": `- Architecture: explicit over clever (P5); a plausible host-only concern that does not
  change the user's direction → TASTE; a host-only recommendation that changes the user's stated
  direction → TASTE, because the single-host review cannot trigger a USER CHALLENGE. ${DIRECTION_CHANGE}`,
    "outside-skip": `   - the "## Outside Voice" section of standalone plan-review and plan-eng-review only
     (cross-model review is unavailable on this host; run each inline review once without substituting another local agent)`,
    verification: verificationChecklist(
        "- [ ] plan-review: host-only findings table produced with `Cross-model: N/A` and `[external-claude-unavailable]`",
        "- [ ] plan-design-review: actual host-only design checks with `Cross-model: N/A` when applicable",
        "- [ ] plan-eng-review: architecture findings + test-gap decisions + host-only findings table with the same tag",
        "; verify that the Case findings identify the current host as their source and note that cross-model review was unavailable",
    ),
    "final-summary": finalSummary(
        "- plan-review: <summary> · Voices: host-only · Cross-model: N/A `[external-claude-unavailable]`",
        "design checks <actual host-only results> · Cross-model: N/A · visual limits <what could not be checked, if anything>",
        "- plan-eng-review: <summary> · Voices: host-only · Cross-model: N/A",
    ),
    audit: `### Cross-model availability values for final publication

Do not publish separate voice rows. Fill both fixed voice objects in \`AUTOPLAN_REVIEW_INPUT\`
with the phase's real \`status\`, \`source: "unavailable"\`, \`consensusConfirmed: 0\`, and
\`consensusDisagree: 0\`. The single \`write-autoplan\` transaction validates and publishes these
voice records with the review records without inventing a second voice.

Print \`[external-claude-unavailable]\` with the completion summary so the user sees why both
consensus counts are zero.`,
    "important-gates": IMPORTANT_GATES,
};

/**
 * 生成 Autoplan 规划复核阶段的宿主片段
 * @param ctx 构建上下文
 * @param fragment 片段名称
 * @returns 规划复核片段或空值
 */
function planningFragment(ctx: BuildContext, fragment: string): string | undefined {
    const isCodex = (ctx.hostName ?? "claude") === "codex";
    if (fragment === "setup") {
        const reviewMode = isCodex
            ? `The inline plan-review and plan-eng-review phases each complete one full single-host
review. Run the availability preflight once and reuse its \`[external-claude-unavailable]\`
downgrade status in all applicable phases. If the Plan includes UI, use the existing Design Runtime entry's Autoplan branch after visual work and before the seven design checks.
That branch uses the preflight result and the preceding requirement findings for the single-host review.
Never substitute another local agent or second local Codex.`
            : `The inline plan-review and plan-eng-review phases complete their preliminary investigation,
then use the same blind-Agent/contextual-Codex participants before their main checks, byte-identical common-base block,
fixed context asymmetry, ordering, and degradation behavior. Run the preflight once and reuse its
result in all applicable phases, including the existing Design Runtime entry's Autoplan branch,
and the existing Case review protocol. After visual work and before the seven design checks, pass
preceding requirement findings only to contextual Codex through that design entry; its blind review
receives the complete current Plan without preceding summaries. Retain the actual design scorecard,
source, and degradation for verification and the final summary.`;
        return `## Phase 0.5 — Planning outside-voice preflight

${reviewMode}

Case uses its existing review protocol after actual CASE preparation, save checks, and counter-evidence,
before the complete behavioral primary review. Contextual input contains only preparation observations,
actual decisions, and open questions already available at that point, not invented primary conclusions.
Keep the existing host downgrade and full primary review.

${genPlanningVoicePreflight(ctx)}`;
    }

    if (fragment === "plan-review") {
        const decisionRule = isCodex
            ? `A single-host recommendation that changes the user's stated premise, scope, or approach is a
Taste decision: the user's original direction stays the default and the change is shown at the final gate.`
            : `When both voices recommend the same change to the user's stated direction → USER CHALLENGE, never auto-decided.
This includes merging, splitting, adding, or removing a premise, scope item, or approach. If only one voice
recommends that change, it is a Taste decision: the user's original direction stays the default and
the change is shown at the final gate.`;
        return `Run after premise, alternatives and scope investigation, before the eleven checks.
Use the latest revision and only findings actually available now.

${genPlanningVoicePass(ctx, "plan-review")}

${decisionRule}
${DIRECTION_CHANGE}

**Required Plan Review outputs:** premise result · eleven-check findings · seven-column failure modes in the Plan when present
(omit the seven-column failure modes section when there are no entries) · auto-decision list retained for the final gate · NOT-in-scope · What-already-exists · ${isCodex ? "host-only findings table" : "actual outside-review source and any limitation; consensus table only with two usable opinions"}.`;
    }

    if (fragment === "eng-review") {
        const decisionRule = isCodex
            ? `A single-host recommendation that changes the user's stated direction is a Taste decision:
the user's original direction stays the default and the change is shown at the final gate.`
            : `When both voices recommend the same change to the user's stated direction → USER CHALLENGE, never auto-decided.
If only one voice recommends that change, it is a Taste decision: the user's original direction stays the
default and the change is shown at the final gate.`;
        return `Run after Scope Challenge, before Architecture, Code Quality, Tests and Performance.
Use the latest Plan revision and the exact CASE saved, read back, and reviewed in the preceding phase.
If that CASE is missing, pause the engineering and publication steps that depend on it.

${genPlanningVoicePass(ctx, "plan-eng-review")}

${decisionRule}
${DIRECTION_CHANGE}

**Required Engineering outputs:** architecture findings written to the plan body · auto-decision list retained for
the final gate · data flow · five-column failure modes for new code paths
(omit the five-column failure modes section when there are no new code paths) · test-gap decisions and actual Tests checklist · NOT-in-scope · What-already-exists ·
${isCodex ? "host-only findings table" : "actual outside-review source and any limitation; consensus table only with two usable opinions"}.`;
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
    const fragments = (ctx.hostName ?? "claude") === "codex"
        ? CODEX_FRAGMENTS
        : CLAUDE_FRAGMENTS;
    // 只查片段表自己的名字，防止原型链名字被当作合法片段
    const value = Object.hasOwn(fragments, fragment) ? fragments[fragment] : undefined;
    if (value === undefined) {
        throw new Error(`unknown AUTOPLAN_VOICE_RULES fragment "${fragment}"`);
    }
    return value;
}
