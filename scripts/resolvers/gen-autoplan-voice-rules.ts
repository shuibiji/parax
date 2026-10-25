/**
 * @fileoverview 构建 Autoplan 各阶段的独立复核和决策片段
 */

import type {BuildContext} from ".";
import {
    genPlanningVoicePass,
    genPlanningVoicePreflight,
} from "./gen-planning-voice-protocol.ts";

// Claude 宿主使用的 Autoplan 决策和复核片段
const CLAUDE_FRAGMENTS: Record<string, string> = {
    classification: `## Decision Classification

Every auto-decision is classified:

**Mechanical** — one clearly right answer. Auto-decide silently.
Examples: keep required evidence, reduce scope on a complete plan (always no).

**Taste** — reasonable people could disagree. Auto-decide with a recommendation, but surface at the final gate. Three natural sources:
1. **Close approaches** — top two are both viable with different tradeoffs.
2. **Borderline scope** — in blast radius but 3-5 files, or ambiguous radius.
3. **Codex disagreements** — codex recommends differently and has a valid point.

**User Challenge** — a proposed change to the user's stated direction (merge, split, add,
remove a premise/scope/approach the user specified) that meets the user-challenge trigger: both
voices recommend it. A change raised by only one voice is a Taste decision instead. A User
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
    "user-challenge-trigger": "when both voices recommend changing the user's stated direction; a change raised by only one voice is handled as a Taste decision.",
    "eng-architecture-override": `- Architecture: explicit over clever (P5); codex disagrees with a valid reason without changing
  the user's direction → TASTE; a change to the user's stated direction raised by both voices →
  USER CHALLENGE; raised by only one voice → TASTE.`,
    "outside-skip": `   - the "## Outside Voice" section of plan-review and plan-eng-review (you run your OWN dual
     voices per phase below and use only the results actually usable in that phase — running the
     review's too would double the codex + subagent calls); plan-design-review and plan-case-review
     keep their own existing review paths`,
    verification: `- [ ] plan-review: premise assessment + eleven-check findings (or "examined X, nothing flagged")
- [ ] plan-review: NOT-in-scope + What-already-exists written
- [ ] plan-review: outside-voice result table produced with exact source and degradation status
- [ ] plan-design-review: applicable seven passes and the current adopted images and notes (the approval is a Taste decision shown at the final gate), or explicit no-UI outcome
- [ ] plan-case-review: complete CASE candidate, current Plan coverage and visual associations
- [ ] plan-eng-review: architecture findings + test-gap decisions + consensus table
- [ ] plan-eng-review: NOT-in-scope + What-already-exists written; actual Tests checklist path retained
- [ ] final Plan, CASE, approved images, applicable phase tasks and checklist agree`,
    "final-summary": `### Decisions: N total (M auto-decided · K taste · J user challenges)

### User Challenges  (proposed changes to your stated direction)
<per challenge: You said … / Recommendation and actual sources … / Why … / Might be missing … / Cost if wrong …>

### Your Choices  (taste decisions)
<per taste: I recommend X (principle). Y is also viable: [1-line downstream impact]>

### Auto-Decided: M decisions

### Review Scores
- plan-review: <summary> · Voices: Codex <summary>, Claude subagent <summary>, source <actual source> · consensus <X/5 confirmed, or N/A for one voice>
- plan-design-review: <summary or "skipped — no UI scope"> · visual status <…>
- plan-case-review: <summary> · CASE <exact candidate> · actual review source and limits
- plan-eng-review: <summary> · Voices: Codex <summary>, Claude subagent <summary>, source <actual source> · consensus <X/6 confirmed, or N/A for one voice>`,
    audit: `### Dual-voice audit values for final publication

Do not publish separate voice rows. Fill the fixed \`planReviewVoice\` and
\`engineeringReviewVoice\` objects in \`AUTOPLAN_REVIEW_INPUT\` from the completed phase results.
Set \`status\` to that phase's real verdict (\`clean\` or \`issues_found\`), \`source\` to the
usable outside returns (\`codex+subagent\`, \`codex-only\`, \`subagent-only\`, or \`unavailable\`),
and the two consensus counts to the exact totals from that phase's consensus table. The single
\`write-autoplan\` transaction validates and publishes both voice records with the review records.`,
    "important-gates": `- **One final business approval gate:** retain disputed premises and every User Challenge
  for the final gate. Do not add a premise-confirmation stop mid-run. Every other question raised by
  a loaded Skill follows the three-way classification; approving a design image is a Taste decision,
  auto-decided and shown at the final gate.`,
};

// Codex 宿主使用的 Autoplan 决策和复核片段
const CODEX_FRAGMENTS: Record<string, string> = {
    classification: `## Decision Classification

Every auto-decision is classified:

**Mechanical** — one clearly right answer. Auto-decide silently.
Examples: keep required evidence, reduce scope on a complete plan (always no).

**Taste** — reasonable people could disagree. Auto-decide with a recommendation, but surface at the final gate. Three natural sources:
1. **Close approaches** — top two are both viable with different tradeoffs.
2. **Borderline scope** — in blast radius but 3-5 files, or ambiguous radius.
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
    "user-challenge-trigger": "when both voices recommend changing the user's stated direction; this host has only the single-host review, so its recommendation to change direction is handled as a Taste decision.",
    "eng-architecture-override": `- Architecture: explicit over clever (P5); a plausible host-only concern that does not
  change the user's direction → TASTE; a host-only recommendation that changes the user's stated
  direction → TASTE, because the single-host review cannot trigger a USER CHALLENGE.`,
    "outside-skip": `   - the "## Outside Voice" section (the external cross-model voice is unavailable on
     this host; autoplan runs each inline review once and never substitutes another local agent)`,
    verification: `- [ ] plan-review: premise assessment + eleven-check findings (or "examined X, nothing flagged")
- [ ] plan-review: NOT-in-scope + What-already-exists written
- [ ] plan-review: host-only findings table produced with \`Cross-model: N/A\` and \`[external-claude-unavailable]\`
- [ ] plan-design-review: applicable seven passes and the current adopted images and notes (the approval is a Taste decision shown at the final gate), or explicit no-UI outcome
- [ ] plan-case-review: complete CASE candidate, current Plan coverage and visual associations
- [ ] plan-eng-review: architecture findings + test-gap decisions + host-only findings table with the same tag
- [ ] plan-eng-review: NOT-in-scope + What-already-exists written; actual Tests checklist path retained
- [ ] final Plan, CASE, approved images, applicable phase tasks and checklist agree`,
    "final-summary": `### Decisions: N total (M auto-decided · K taste · J user challenges)

### User Challenges  (proposed changes to your stated direction)
<per challenge: You said … / Recommendation and actual sources … / Why … / Might be missing … / Cost if wrong …>

### Your Choices  (taste decisions)
<per taste: I recommend X (principle). Y is also viable: [1-line downstream impact]>

### Auto-Decided: M decisions

### Review Scores
- plan-review: <summary> · Voices: host-only · Cross-model: N/A \`[external-claude-unavailable]\`
- plan-design-review: <summary or "skipped — no UI scope"> · visual status <…>
- plan-case-review: <summary> · CASE <exact candidate> · actual review source and limits
- plan-eng-review: <summary> · Voices: host-only · Cross-model: N/A`,
    audit: `### Cross-model availability values for final publication

Do not publish separate voice rows. Fill both fixed voice objects in \`AUTOPLAN_REVIEW_INPUT\`
with the phase's real \`status\`, \`source: "unavailable"\`, \`consensusConfirmed: 0\`, and
\`consensusDisagree: 0\`. The single \`write-autoplan\` transaction validates and publishes these
voice records with the review records without inventing a second voice.

Print \`[external-claude-unavailable]\` with the completion summary so the user sees why both
consensus counts are zero.`,
    "important-gates": `- **One final business approval gate:** retain disputed premises and every User Challenge
  for the final gate. Do not add a mid-run premise confirmation. Every other question raised by a
  loaded Skill follows the three-way classification; approving a design image is a Taste decision,
  auto-decided and shown at the final gate.`,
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
downgrade status in both phases. Never substitute another local agent or second local Codex.`
            : `The inline plan-review and plan-eng-review phases complete their preliminary investigation,
then use the same blind-Agent/contextual-Codex participants before their main checks, byte-identical common-base block,
fixed context asymmetry, ordering, and degradation behavior. Run the preflight once and reuse its
result in both review phases and the existing Case review protocol.`;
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
            : `Build the consensus table after both attempted voices return. Label blind versus contextual
inputs and state that their contexts differed by design (one row per fixed dimension; CONFIRMED = both
voices judge it the same way; DISAGREE = their judgments differ → taste decision; missing voice = N/A
with both counts zero).
When both voices recommend changing the user's stated direction → USER CHALLENGE, never auto-decided.
This includes merging, splitting, adding, or removing a premise, scope item, or approach. A direction
change raised by only one voice is a Taste decision: the user's original direction stays the default and
the change is shown at the final gate.`;
        return `Run after premise, alternatives and scope investigation, before the eleven checks.
Use the latest revision and only findings actually available now.

${genPlanningVoicePass(ctx, "plan-review")}

${decisionRule}

**Required Plan Review outputs:** premise result · eleven-check findings and seven-column failure modes
written into the plan body · auto-decision list retained for the final gate · NOT-in-scope · What-already-exists · ${isCodex ? "host-only findings table" : "consensus table"}.`;
    }

    if (fragment === "eng-review") {
        const decisionRule = isCodex
            ? `A single-host recommendation that changes the user's stated direction is a Taste decision:
the user's original direction stays the default and the change is shown at the final gate.`
            : `Build the engineering consensus table after both attempted voices return. Label blind
versus contextual inputs and state that their contexts differed by design (one row per fixed
dimension; CONFIRMED = both voices judge it the same way; DISAGREE = their judgments differ → taste
decision; missing voice = N/A with both counts zero).
When both voices recommend changing the user's stated direction → USER CHALLENGE, never auto-decided.
A direction change raised by only one voice is a Taste decision: the user's original direction stays the
default and the change is shown at the final gate.`;
        return `Run after Scope Challenge, before Architecture, Code Quality, Tests and Performance.
Use the latest revision and the exact current CASE candidate as applicable evidence.

${genPlanningVoicePass(ctx, "plan-eng-review")}

${decisionRule}

**Required Engineering outputs:** architecture findings written to the plan body · auto-decision list retained for
the final gate · five-column failure modes and data flow · test-gap decisions and actual Tests checklist · NOT-in-scope · What-already-exists ·
${isCodex ? "host-only findings table" : "engineering consensus table"}.`;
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
