import type {BuildContext} from "./index.ts";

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
    "phase-order": "Intake → Codex preflight → plan-review → plan-eng-review → Final Gate → plan-case",
    "user-challenge-trigger": "when both voices agree the user's stated direction should change.",
    "eng-architecture-override": `- Architecture: explicit over clever (P5); codex disagrees with a valid reason → TASTE;
  both voices agree the user's stated direction should change → USER CHALLENGE.`,
    "outside-skip": `   - the "## Outside Voice" section (you run your OWN dual voices per phase below —
     running the review's too would double the codex + subagent calls)`,
    setup: `## Phase 0.5 — Codex preflight (dual voice)

Each phase gets a second, independent read. **Master switch first:**
\`bun \${PARAX_ROOT}/bin/parax-config.ts get codex_reviews\`. If \`disabled\` → skip the codex
voice for every phase, run single-voice (Claude subagent only), tag \`[codex-disabled]\`; print
"Codex off (codex_reviews disabled). Re-enable: \`parax-config set codex_reviews enabled\`." Otherwise
probe once:
\`bun \${PARAX_ROOT}/bin/parax-codex.ts probe\` (exit 0 = available).
- available → each phase runs BOTH a Claude subagent (Agent tool, foreground) AND a codex voice.
- unavailable (exit ≠ 0) → single-voice; tag \`[codex-unavailable]\`; never blocks.
- A Codex invocation whose \`status\` is not \`"ok"\`, or whose \`agent_text\` is empty
  (including auth failure or timeout) → proceed Claude-only; tag \`[codex-unavailable]\`;
  record the missing voice as N/A; never blocks.
- Claude subagent (Agent tool) fails or times out → proceed with codex-only voice;
  tag \`[subagent-unavailable]\`. This is a quality bonus, not a gate; never blocks.

For each dual-voice phase, assemble the complete challenge once — including the
filesystem boundary instruction below — and write it to one byte-identical shared prompt file
named \`autoplan-voice-<phase>-<unique>.md\` under
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/\`. Both voices must read that same file: invoke the
Agent tool in the foreground with an instruction to read the absolute file path in full, and
feed Codex stdin from that exact path. Do not reconstruct or paraphrase the prompt for either voice.
Keep the file through the phase so the audit can prove both calls used the same evidence.

The Claude subagent is the OUTSIDE voice (fresh context, no prior-phase findings —
genuine independence). It does NOT replace the inline primary review; it challenges it.`,
    "plan-review": `**Dual voices:** run the Claude subagent first (Agent tool, foreground), then codex.

- **Claude subagent (outside voice):** "Read plan.md at \`<path>\`.
  (If REPO_ROOT is non-empty: "The project root is \`<repo_root>\`. Before reading any
  files referenced in the plan, change to that directory — all relative paths in the
  plan are relative to the project root." If REPO_ROOT is empty, omit those two
  sentences — the project may not be in a git repo.)
  You have NOT seen any prior review. Challenge:
  premises stated or assumed? Right problem? Alternatives dismissed too fast?
  6-month regret? For each finding: what's wrong, severity, fix."
- **Codex voice:** pipe the same prompt (prefixed with the filesystem boundary instruction above) to \`bun \${PARAX_ROOT}/bin/parax-codex.ts run consult\`.

Build the consensus table (CONFIRMED = both agree; DISAGREE = differ → taste decision;
missing voice = N/A). When BOTH voices agree the user's stated direction should change
(merge/split/add/remove a premise/scope/approach) → USER CHALLENGE, never auto-decided.
If both also flag it as a security/feasibility risk, say so in the challenge framing.

**Phase 1 outputs:** premise gate result · seven-dimension findings (written directly
into plan body sections, plus scratch ## Decision Audit Trail rows for Phase 3.1 to
feed the ledger-driven report) · NOT-in-scope · What-already-exists ·
consensus table.`,
    "eng-review": `**Dual voices:** Claude subagent first, then codex (same mechanism as Phase 1).
- **Claude subagent:** "Read plan.md at \`<path>\`.
  (If REPO_ROOT is non-empty: "The project root is \`<repo_root>\`. Before reading any
  files referenced in the plan, change to that directory — all relative paths in the
  plan are relative to the project root." If REPO_ROOT is empty, omit those two
  sentences.)
  No prior review seen. Architecture sound? Coupling?
  Edge/error paths? Test gaps? Security surface? Hidden complexity? For each finding:
  what's wrong, severity, fix."
- **Codex voice:** pipe the same prompt (prefixed with the filesystem boundary instruction above) to \`bun \${PARAX_ROOT}/bin/parax-codex.ts run consult\`.

Build the eng consensus table (same rules as Phase 1).

**Phase 2 outputs:** architecture findings (written to plan body + scratch Decision Audit Trail rows) · failure-modes / data-flow · test-gap decisions · NOT-in-scope · What-already-exists · consensus table.`,
    verification: `- [ ] plan-review: premise gate result + per-dimension findings (or "examined X, nothing flagged")
- [ ] plan-review: NOT-in-scope + What-already-exists written
- [ ] plan-review: consensus table produced (or "single voice — codex unavailable")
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

One audit entry per phase that ran dual voices. Forensic only — no consumer gates on it.
The \`type\` marks it as an audit entry; \`status\` carries the phase's real verdict
(\`clean\` / \`issues_found\`), matching every other record — it is NOT a status of its own.

\`\`\`
echo '{"type":"autoplan-voices","ts":"<ISO-8601>","status":"clean|issues_found","source":"codex+subagent|codex-only|subagent-only|unavailable","phase":"plan-review","via":"autoplan","consensus_confirmed":N,"consensus_disagree":N,"commit":"<short-sha>"}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
echo '{"type":"autoplan-voices","ts":"<ISO-8601>","status":"clean|issues_found","source":"codex+subagent|codex-only|subagent-only|unavailable","phase":"plan-eng-review","via":"autoplan","consensus_confirmed":N,"consensus_disagree":N,"commit":"<short-sha>"}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
\`\`\`

\`source\` = which voice(s) actually ran. \`consensus_confirmed\` / \`consensus_disagree\` =
counts from the consensus tables.`,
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
    setup: `## Phase 0.5 — Cross-model voice availability

The external Claude voice used by the Claude-host workflow is unavailable inside Codex.
Print \`[external-claude-unavailable]\` once, then run each review phase as a clearly
labeled single-host review. Do not dispatch another local Codex agent or invoke this host
through \`parax-codex.ts\` and present the result as a different model.

This is a quality downgrade, not permission to skip analysis. Each inline review still
runs at full depth against the same plan and code evidence. Cross-model consensus is N/A,
all proposed changes to the user's stated direction become User Challenges, and the
premise-confirmation and Final Approval gates remain mandatory.`,
    "plan-review": `**Voice mode:** single-host review. Tag the phase
\`[external-claude-unavailable]\`; do not claim dual-voice or independent-model evidence.
During the inline review, apply this challenge in full: premises stated or assumed?
Right problem? Alternatives dismissed too fast? Six-month regret? For each finding,
state what is wrong, severity, and fix.

Do not build a consensus table. Produce a host-only findings table with
\`Cross-model: N/A\`. Any recommendation to merge, split, add, or remove a
premise, scope item, or user-chosen approach is a USER CHALLENGE and is never
auto-decided.

**Phase 1 outputs:** premise gate result · seven-dimension findings (written directly
into plan body sections, plus scratch ## Decision Audit Trail rows for Phase 3.1 to
feed the ledger-driven report) · NOT-in-scope · What-already-exists ·
host-only findings table tagged \`[external-claude-unavailable]\`.`,
    "eng-review": `**Voice mode:** single-host review. Tag the phase
\`[external-claude-unavailable]\`; do not claim dual-voice or independent-model evidence.
During the inline review, apply this challenge in full: architecture sound? Coupling?
Edge/error paths? Test gaps? Security surface? Hidden complexity? For each finding,
state what is wrong, severity, and fix.

Do not build a consensus table. Produce a host-only findings table with
\`Cross-model: N/A\`. Any recommendation that changes the user's stated direction
is a USER CHALLENGE and is never auto-decided.

**Phase 2 outputs:** architecture findings (written to plan body + scratch Decision Audit Trail rows) · failure-modes / data-flow · test-gap decisions · NOT-in-scope · What-already-exists · host-only findings table tagged \`[external-claude-unavailable]\`.`,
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
    "important-gates": `- **Two review-decision gates only:** premise confirmation (Phase 1) and the Phase 3 Final
  Approval Gate — user challenges are decided AT that gate, not mid-phase. In this host,
  every single-host recommendation that would change the user's stated direction is a User
  Challenge because no external model corroborated it. Do not stop the review phases to raise
  one; carry it to Phase 3. Everything else is auto-decided with the six principles.
  Plan-case's confirmation before overwriting an existing case is artifact safety, not a
  third review decision gate.`,
};

export function genAutoplanVoiceRules(ctx: BuildContext, fragment?: string): string {
    if (!fragment) {
        throw new Error("AUTOPLAN_VOICE_RULES requires a fragment name");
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
