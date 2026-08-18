import type {BuildContext} from "./index.ts";
import {
    genPlanningVoicePass,
    genPlanningVoicePreflight,
} from "./planning-voice-protocol.ts";

const CLAUDE_FRAGMENTS: Record<string, string> = {
    classification: `## Decision Classification

Every auto-decision is classified:

**Mechanical** — one clearly right answer. Auto-decide silently.
Examples: run codex (always yes), reduce scope on a complete plan (always no).

**Taste** — reasonable people could disagree. Auto-decide with a recommendation, but surface at the final gate. Three natural sources:
1. **Close approaches** — top two are both viable with different tradeoffs.
2. **Borderline scope** — in blast radius but 3-5 files, or ambiguous radius.
3. **Codex disagreements** — codex recommends differently and has a valid point.

**User Challenge** — both voices agree the user's stated direction should change
(merge, split, add, remove a premise/scope/approach the user specified). This is
qualitatively different from a taste decision and is NEVER auto-decided. It goes
to the final gate with richer context:
- **What the user said** (their original direction)
- **What both voices recommend** (the change) and **why**
- **What we might be missing** (explicit blind-spot acknowledgment)
- **If we're wrong, the cost is** (downside of changing a correct direction)

The user's original direction is the default. The voices must make the case for
change, not the other way around.

**Exception:** If both voices flag the change as a security or feasibility risk
(not a preference), the final-gate framing says so explicitly: "Both voices
believe this is a security/feasibility risk, not just a preference."`,
    "phase-order": "Intake → outside-voice preflight → plan-review → plan-eng-review → Final Gate → plan-case",
    "user-challenge-trigger": "when both voices agree the user's stated direction should change.",
    "eng-architecture-override": `- Architecture: explicit over clever (P5); codex disagrees with a valid reason → TASTE;
  both voices agree the user's stated direction should change → USER CHALLENGE.`,
    "outside-skip": `   - the "## Outside Voice" section (you run your OWN dual voices per phase below —
     running the review's too would double the codex + subagent calls)`,
    verification: `- [ ] plan-review: premise gate result + per-dimension findings (or "examined X, nothing flagged")
- [ ] plan-review: NOT-in-scope + What-already-exists written
- [ ] plan-review: outside-voice result table produced with exact source and degradation status
- [ ] plan-eng-review: architecture findings + test-gap decisions + consensus table
- [ ] plan-eng-review: NOT-in-scope + What-already-exists written`,
    "final-summary": `### Decisions: N total (M auto-decided · K taste · J user challenges)

### User Challenges  (both voices disagree with your stated direction)
<per challenge: You said … / Both recommend … / Why … / Might be missing … / Cost if wrong …>

### Your Choices  (taste decisions)
<per taste: I recommend X (principle). Y is also viable: [1-line downstream impact]>

### Auto-Decided: M decisions  [see scratch \`## Decision Audit Trail\`]

### Review Scores
- plan-review: <summary> · Voices: codex <…>, subagent <…>, consensus <X/7>
- plan-eng-review: <summary>`,
    audit: `### 3.3 Persist the dual-voice audit log (A or B only, after 3.2)

Write one audit entry for every completed phase, including single-voice and unavailable results.
Forensic only — no consumer gates on it. The \`type\` marks it as an audit entry; \`status\` carries the phase's real verdict
(\`clean\` / \`issues_found\`), matching every other record — it is NOT a status of its own.

\`\`\`
echo '{"type":"autoplan-voices","ts":"<ISO-8601>","status":"clean|issues_found","source":"codex+subagent|codex-only|subagent-only|unavailable","phase":"plan-review","via":"autoplan","consensus_confirmed":N,"consensus_disagree":N,"commit":"<short-sha>"}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
echo '{"type":"autoplan-voices","ts":"<ISO-8601>","status":"clean|issues_found","source":"codex+subagent|codex-only|subagent-only|unavailable","phase":"plan-eng-review","via":"autoplan","consensus_confirmed":N,"consensus_disagree":N,"commit":"<short-sha>"}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
\`\`\`

\`source\` = which usable outside voice results returned. \`consensus_confirmed\` / \`consensus_disagree\` =
counts from the consensus tables.`,
    "plan-case-audit": `After the validated \`type:"plan-case"\` row, append the voice audit
for the completed case phase using the source and consensus counts retained by plan-case Step 4:

\`\`\`bash
echo '{"type":"autoplan-voices","ts":"<ISO-8601>","status":"clean","source":"codex+subagent|codex-only|subagent-only|unavailable","phase":"plan-case","via":"autoplan","consensus_confirmed":N,"consensus_disagree":N,"commit":"<short-sha>"}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
\`\`\`

Substitute the actual source. With fewer than two usable outside voices, consensus is N/A
and both counts are zero.`,
    "important-gates": `- **Two review-decision gates only:** premise confirmation (Phase 1) and the Phase 3 Final
  Approval Gate — user challenges are decided AT that gate, not mid-phase. Do not stop the
  review phases to raise one; carry it to Phase 3. Everything else is auto-decided with the
  six principles. Plan-case's confirmation before overwriting an existing case is artifact
  safety, not a third review decision gate.`,
};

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
    "phase-order": "Intake → cross-model availability → plan-review → plan-eng-review → Final Gate → plan-case",
    "user-challenge-trigger": "when the single-host review recommends changing the user's stated direction.",
    "eng-architecture-override": `- Architecture: explicit over clever (P5); a plausible host-only concern that does not
  change the user's direction → TASTE; a recommendation that changes the user's stated
  direction → USER CHALLENGE.`,
    "outside-skip": `   - the "## Outside Voice" section (the external cross-model voice is unavailable on
     this host; autoplan runs each inline review once and never substitutes another local agent)`,
    verification: `- [ ] plan-review: premise gate result + per-dimension findings (or "examined X, nothing flagged")
- [ ] plan-review: NOT-in-scope + What-already-exists written
- [ ] plan-review: host-only findings table produced with \`Cross-model: N/A\` and \`[external-claude-unavailable]\`
- [ ] plan-eng-review: architecture findings + test-gap decisions + host-only findings table with the same tag
- [ ] plan-eng-review: NOT-in-scope + What-already-exists written`,
    "final-summary": `### Decisions: N total (M auto-decided · K taste · J user challenges)

### User Challenges  (single-host recommendations that would change your stated direction)
<per challenge: You said … / Host review recommends … / Why … / Might be missing … / Cost if wrong …>

### Your Choices  (taste decisions)
<per taste: I recommend X (principle). Y is also viable: [1-line downstream impact]>

### Auto-Decided: M decisions  [see scratch \`## Decision Audit Trail\`]

### Review Scores
- plan-review: <summary> · Voices: host-only · Cross-model: N/A \`[external-claude-unavailable]\`
- plan-eng-review: <summary> · Voices: host-only · Cross-model: N/A`,
    audit: `### 3.3 Persist the cross-model availability audit (A or B only, after 3.2)

No cross-model round ran. Write one forensic row per phase with \`source:"unavailable"\`
and zero consensus counts. This records the downgrade without inventing a second voice.

\`\`\`
echo '{"type":"autoplan-voices","ts":"<ISO-8601>","status":"clean|issues_found","source":"unavailable","phase":"plan-review","via":"autoplan","consensus_confirmed":0,"consensus_disagree":0,"commit":"<short-sha>"}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
echo '{"type":"autoplan-voices","ts":"<ISO-8601>","status":"clean|issues_found","source":"unavailable","phase":"plan-eng-review","via":"autoplan","consensus_confirmed":0,"consensus_disagree":0,"commit":"<short-sha>"}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
\`\`\`

Print \`[external-claude-unavailable]\` with the completion summary so the user sees why
both consensus counts are zero.`,
    "plan-case-audit": `After the validated \`type:"plan-case"\` row, record the same
cross-model downgrade for the completed case phase without inventing a second voice:

\`\`\`bash
echo '{"type":"autoplan-voices","ts":"<ISO-8601>","status":"clean","source":"unavailable","phase":"plan-case","via":"autoplan","consensus_confirmed":0,"consensus_disagree":0,"commit":"<short-sha>"}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
\`\`\`

Keep \`[external-claude-unavailable]\` in the completion summary.`,
    "important-gates": `- **Two review-decision gates only:** premise confirmation (Phase 1) and the Phase 3 Final
  Approval Gate — user challenges are decided AT that gate, not mid-phase. In this host,
  every single-host recommendation that would change the user's stated direction is a User
  Challenge because no external model corroborated it. Do not stop the review phases to raise
  one; carry it to Phase 3. Everything else is auto-decided with the six principles.
  Plan-case's confirmation before overwriting an existing case is artifact safety, not a
  third review decision gate.`,
};

function planningFragment(ctx: BuildContext, fragment: string): string | undefined {
    const isCodex = (ctx.hostName ?? "claude") === "codex";
    if (fragment === "setup") {
        return `## Phase 0.5 — Planning outside-voice preflight

The inline plan-review and plan-eng-review phases each complete their primary review, then use the
same outside-voice participants, shared-prompt rule, ordering, and degradation behavior. Run the
preflight once and reuse its result in both phases and in plan-case Step 4.

${genPlanningVoicePreflight(ctx)}`;
    }

    if (fragment === "plan-review") {
        const decisionRule = isCodex
            ? `Any single-host recommendation that changes the user's stated premise, scope, or
approach is a USER CHALLENGE and is never auto-decided.`
            : `Build the consensus table (CONFIRMED = both agree; DISAGREE = differ → taste decision;
missing voice = N/A). When BOTH voices agree the user's stated direction should change
(merge/split/add/remove a premise/scope/approach) → USER CHALLENGE, never auto-decided.
A concern raised by only one voice remains a disagreement to resolve against evidence.`;
        return `${genPlanningVoicePass(ctx, "plan-review")}

${decisionRule}

**Phase 1 outputs:** premise result · seven-dimension findings written into the plan body · scratch
Decision Audit Trail rows · NOT-in-scope · What-already-exists · ${isCodex ? "host-only findings table" : "consensus table"}.`;
    }

    if (fragment === "eng-review") {
        const decisionRule = isCodex
            ? `Any single-host recommendation that changes the user's stated direction is a USER
CHALLENGE and is never auto-decided.`
            : `Build the engineering consensus table (CONFIRMED = both agree; DISAGREE = differ → taste
decision; missing voice = N/A). When both voices agree the user's stated direction should change → USER CHALLENGE,
never auto-decided. A concern raised by only one voice remains a disagreement to
resolve against evidence.`;
        return `${genPlanningVoicePass(ctx, "plan-eng-review")}

${decisionRule}

**Phase 2 outputs:** architecture findings written to the plan body · scratch Decision Audit Trail
rows · failure modes and data flow · test-gap decisions · NOT-in-scope · What-already-exists ·
${isCodex ? "host-only findings table" : "engineering consensus table"}.`;
    }

    return undefined;
}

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
    const value = fragments[fragment];
    if (value === undefined) {
        throw new Error(`unknown AUTOPLAN_VOICE_RULES fragment "${fragment}"`);
    }
    return value;
}
