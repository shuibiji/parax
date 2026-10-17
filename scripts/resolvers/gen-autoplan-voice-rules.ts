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

**User Challenge** — any proposed change to the user's stated direction
(merge, split, add, remove a premise/scope/approach the user specified). This is
qualitatively different from a taste decision and is NEVER auto-decided. It goes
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
    "user-challenge-trigger": "when any proposed change would alter the user's stated direction, even with only one usable voice.",
    "eng-architecture-override": `- Architecture: explicit over clever (P5); codex disagrees with a valid reason → TASTE;
  any proposed change to the user's stated direction → USER CHALLENGE, even from one voice.`,
    "outside-skip": `   - the "## Outside Voice" section (you run your OWN dual voices per phase below —
     running the review's too would double the codex + subagent calls)`,
    verification: `- [ ] plan-review: premise assessment + eleven-check findings (or "examined X, nothing flagged")
- [ ] plan-review: NOT-in-scope + What-already-exists written
- [ ] plan-review: outside-voice result table produced with exact source and degradation status
- [ ] plan-design-review: applicable seven passes and current approved references, or explicit no-UI outcome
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
- plan-review: <summary> · Voices: codex <…>, subagent <…>, consensus <X/7>
- plan-design-review: <summary or "skipped — no UI scope"> · visual status <…>
- plan-case-review: <summary> · CASE <exact candidate> · actual review source and limits
- plan-eng-review: <summary>`,
    audit: `### Dual-voice audit values for final publication

Do not publish separate voice rows. Fill the fixed \`planReviewVoice\` and
\`engineeringReviewVoice\` objects in \`AUTOPLAN_REVIEW_INPUT\` from the completed phase results.
Set \`status\` to that phase's real verdict (\`clean\` or \`issues_found\`), \`source\` to the
usable outside returns (\`codex+subagent\`, \`codex-only\`, \`subagent-only\`, or \`unavailable\`),
and the two consensus counts to the exact totals from that phase's consensus table. The single
\`write-autoplan\` transaction validates and publishes both voice records with the review records.`,
    "important-gates": `- **One final business approval gate:** retain disputed premises and every proposed change
  to the user's direction for the final gate. Do not add a premise-confirmation stop mid-run.
  Other business decisions follow the six principles; public permissions for privacy, external
  actions and image approval still apply independently.`,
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

**User Challenge** — the host review recommends changing the user's stated direction
(merge, split, add, remove a premise/scope/approach the user specified). Because the
external cross-model voice is unavailable, any such recommendation is NEVER auto-decided.
It goes to the final gate with richer context:
- **What the user said** (their original direction)
- **What the host review recommends** (the change) and **why**
- **What the review might be missing** (explicit blind-spot acknowledgment)
- **If the review is wrong, the cost is** (downside of changing a correct direction)

The user's original direction is the default. The single-host review must make the case
for change, not the other way around.

**Exception:** If the host review flags the change as a security or feasibility risk
(not a preference), the final-gate framing says so explicitly. The user still decides.`,
    "phase-order": "Intake → cross-model availability → plan-review → conditional plan-design-review → plan-case-review → plan-eng-review → Final Gate",
    "user-challenge-trigger": "when the single-host review recommends changing the user's stated direction.",
    "eng-architecture-override": `- Architecture: explicit over clever (P5); a plausible host-only concern that does not
  change the user's direction → TASTE; a recommendation that changes the user's stated
  direction → USER CHALLENGE.`,
    "outside-skip": `   - the "## Outside Voice" section (the external cross-model voice is unavailable on
     this host; autoplan runs each inline review once and never substitutes another local agent)`,
    verification: `- [ ] plan-review: premise assessment + eleven-check findings (or "examined X, nothing flagged")
- [ ] plan-review: NOT-in-scope + What-already-exists written
- [ ] plan-review: host-only findings table produced with \`Cross-model: N/A\` and \`[external-claude-unavailable]\`
- [ ] plan-design-review: applicable seven passes and current approved references, or explicit no-UI outcome
- [ ] plan-case-review: complete CASE candidate, current Plan coverage and visual associations
- [ ] plan-eng-review: architecture findings + test-gap decisions + host-only findings table with the same tag
- [ ] plan-eng-review: NOT-in-scope + What-already-exists written; actual Tests checklist path retained
- [ ] final Plan, CASE, approved images, applicable phase tasks and checklist agree`,
    "final-summary": `### Decisions: N total (M auto-decided · K taste · J user challenges)

### User Challenges  (single-host recommendations that would change your stated direction)
<per challenge: You said … / Host review recommends … / Why … / Might be missing … / Cost if wrong …>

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
    "important-gates": `- **One final business approval gate:** retain disputed premises and every single-host
  recommendation that would change the user's direction for the final gate. Do not add a
  mid-run premise confirmation. Other business decisions follow the six principles; public permissions
  for privacy, external actions and image approval still apply independently.`,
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
Do not add a Case fragment or another review round; keep the existing host downgrade and full primary review.

${genPlanningVoicePreflight(ctx)}`;
    }

    if (fragment === "plan-review") {
        const decisionRule = isCodex
            ? `Any single-host recommendation that changes the user's stated premise, scope, or
approach is a USER CHALLENGE and is never auto-decided.`
            : `Build the consensus table only after both usable returns. Label blind versus contextual
inputs and state that their contexts differed by design (CONFIRMED = both surfaced the issue;
DISAGREE = findings differ → taste decision; missing voice = N/A).
When BOTH voices agree the user's stated direction should change → USER CHALLENGE, never auto-decided.
This includes merging, splitting, adding, or removing a premise, scope item, or approach. A concern
raised by only one voice still cannot authorize a change to the user's direction; retain it for the final gate.`;
        return `Run after premise, alternatives and scope investigation, before the eleven checks.
Use the latest revision and only findings actually available now.

${genPlanningVoicePass(ctx, "plan-review")}

${decisionRule}

**Required Plan Review outputs:** premise result · eleven-check findings and seven-column failure modes
written into the plan body · auto-decision list retained for the final gate · NOT-in-scope · What-already-exists · ${isCodex ? "host-only findings table" : "consensus table"}.`;
    }

    if (fragment === "eng-review") {
        const decisionRule = isCodex
            ? `Any single-host recommendation that changes the user's stated direction is a USER
CHALLENGE and is never auto-decided.`
            : `Build the engineering consensus table only after both usable returns. Label blind
versus contextual inputs and state that their contexts differed by design (CONFIRMED = both surfaced
the issue; DISAGREE = findings differ → taste decision; missing voice = N/A).
When both voices agree the user's stated direction should change → USER CHALLENGE, never auto-decided.
A concern raised by only one voice still cannot authorize a direction change; retain it for the final gate.`;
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
