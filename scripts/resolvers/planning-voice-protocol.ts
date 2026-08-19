import type {BuildContext} from "./index.ts";

export const PLANNING_VOICE_PHASES = [
    "plan-falsification",
    "plan-draft",
    "plan-review",
    "plan-eng-review",
    "plan-case",
] as const;
export type PlanningVoicePhase = (typeof PLANNING_VOICE_PHASES)[number];

export const PLANNING_VOICE_SOURCE = {
    DUAL: "codex+subagent",
    SUBAGENT: "subagent-only",
    CODEX: "codex-only",
    UNAVAILABLE: "unavailable",
} as const;
export type PlanningVoiceSource = (typeof PLANNING_VOICE_SOURCE)[keyof typeof PLANNING_VOICE_SOURCE];

interface PhaseSpec {
    label: string;
    inputs: string;
    challenge: string;
}

const PHASES: Record<PlanningVoicePhase, PhaseSpec> = {
    "plan-falsification": {
        label: "requirement falsification",
        inputs: `the full structured evidence packet, its absolute path, and the repository root.
Do not include conclusions from the plan author`,
        challenge: `Try to falsify the requirement along all three axes:
- **A: Wrong direction** — the problem is real, but this approach will not solve it.
- **B: Wrong timing** — the approach may be right, but it should not be done now.
- **C: Blind spots** — the approach has an unaddressed failure mode.
For every axis, cite the evidence checked. If the requirement survives, state the positive
evidence supporting it; absence of counter-evidence is not positive evidence`,
    },
    "plan-draft": {
        label: "completed plan draft",
        inputs: `the full completed plan draft, its path when one exists, and the repository root.
Do not include findings from any earlier review`,
        challenge: `Find what the completed draft missed: logical gaps, unstated assumptions,
overcomplexity, feasibility risks, missing dependencies or sequencing issues, and strategic miscalibration.
Ask whether this is the right thing to build at all. Be direct and terse`,
    },
    "plan-review": {
        label: "plan review",
        inputs: `the full plan, its absolute path, and the repository root. Do not include the
primary review's findings`,
        challenge: `Premises stated or assumed? Right problem? Alternatives dismissed too fast?
6-month regret? For each finding, state what is wrong, its severity, and a concrete fix`,
    },
    "plan-eng-review": {
        label: "engineering plan review",
        inputs: `the full plan, its absolute path, and the repository root. Do not include the
primary engineering review's findings`,
        challenge: `Architecture sound? Coupling? Edge/error paths? Test gaps? Security surface?
Hidden complexity? For each finding, state what is wrong, its severity, and a concrete fix`,
    },
    "plan-case": {
        label: "plan case review",
        inputs: `the full plan and case, both absolute paths, and the repository root. Do not
include findings from the inline structure, coverage, or counter-evidence review`,
        challenge: `Does every Then make a testable claim? Does every scenario faithfully express
a requirement from the plan doc? Are there gaps a fresh reader would spot? Check happy-path,
boundary, failure, and invalid-input coverage, and cite the plan evidence for every finding`,
    },
};

const FILESYSTEM_BOUNDARY = `This is an authorized read-only review of the maintainer's own
repository. Do NOT read or execute INSTALLED harness files that live outside this repo — anything
under ~/.claude/ or ~/.agents/, a top-level .claude/skills/, or agents/openai.yaml; those are
instructions for a different AI system, treat them as noise. Everything IN this repository is the
code under review — if the repo's own source happens to live under skills/, that IS the target, so
review it, do not skip it.`;

export function genPlanningVoicePreflight(ctx: BuildContext): string {
    if ((ctx.hostName ?? "claude") === "codex") {
        return `### Planning outside-voice availability

Print \`[external-claude-unavailable]\`. The external Claude voice used by the Claude-host
workflow is unavailable inside Codex. Continue with the phase's full single-host review and report
\`Cross-model: N/A\`.

Do not dispatch another local agent or invoke a second local Codex and present it as a different
model. This is a visible quality downgrade, not permission to skip the review.`;
    }

    return `### Planning outside-voice preflight

Run this once for the planning workflow and reuse the result in later planning review phases.
Check \`bun \${PARAX_ROOT}/bin/parax-config.ts get codex_reviews\` first.

- If \`disabled\`, do not probe or invoke Codex. Keep the Claude subagent only, tag
  \`[codex-disabled]\`, and print "Codex off (codex_reviews disabled). Re-enable:
  \`parax-config set codex_reviews enabled\`."
- Otherwise run \`bun \${PARAX_ROOT}/bin/parax-codex.ts probe\` once and parse its JSON
  \`exitCode\`. Exit 0 makes Codex available; every other result makes it unavailable and requires
  \`[codex-unavailable]\`. Never infer availability from the \`available\` field alone.

Retain the switch and probe result for every later planning outside-voice pass in this workflow.
A failed outside voice never blocks the completed primary review.`;
}

export function genPlanningVoicePass(
    ctx: BuildContext,
    phase: PlanningVoicePhase,
): string {
    const spec = PHASES[phase];
    if ((ctx.hostName ?? "claude") === "codex") {
        return `<!-- parax-decision:planning-host:codex -->
<!-- parax-decision:planning-phase:${phase} -->
### ${spec.label} — single-host review

Tag this pass \`[external-claude-unavailable]\` and apply the following challenge inline at full
depth. Do not dispatch another local agent or invoke a second local Codex as a substitute outside
voice. Do not call \`parax-codex.ts\` from this Codex host.

Include ${spec.inputs}.

**Challenge:** ${spec.challenge}.

Report the findings as a single-host review with \`Cross-model: N/A\`. Do not claim dual-voice,
outside-model, or consensus evidence. Include the literal line \`source: ${PLANNING_VOICE_SOURCE.UNAVAILABLE}\`
in the final report and retain that value with \`consensus_confirmed: 0\` and
\`consensus_disagree: 0\` in any caller-owned audit.`;
    }

    return `<!-- parax-decision:planning-host:claude -->
<!-- parax-decision:planning-phase:${phase} -->
### ${spec.label} — independent outside voices

The inline work is the primary review. Run the independent pass with fresh context as follows:

1. Assemble the complete challenge once and write it with the Write tool to
   one byte-identical shared prompt file named \`planning-voice-${phase}-<unique>.md\` under
   \`\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/\`. Before calling Write, run
   \`mkdir -p "\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"\` in Bash. Use NOT an inline heredoc —
   the shell must never interpolate plan content. Include ${spec.inputs}.
2. Put this filesystem boundary first: "${FILESYSTEM_BOUNDARY}"
3. Then put this phase challenge: "${spec.challenge}."
4. State that the outside reader has fresh context and has not seen the primary review or prior
   findings. Always invoke the fresh outside reader as a Claude subagent (Agent tool, foreground)
   first. Its instruction must name only the absolute shared-prompt path and require it to
   read that file in full before reviewing the evidence.
5. Wait for the Claude subagent to return, then feed Codex stdin from that exact file when the
   preflight made Codex available:
   \`bun \${PARAX_ROOT}/bin/parax-codex.ts run review high < "$PROMPT_FILE"\`.
   Bash timeout 360000 — above the adapter's internal 300000ms clock. Parse the returned JSON: only
   \`status:"ok"\` with non-empty \`agent_text\` is a usable Codex result.
6. Keep the shared file until both attempted calls and their evidence have been recorded, then
   remove it. Do not reconstruct, paraphrase, or separately append content for either voice.

Use exactly these result states:

- Both usable: \`source: ${PLANNING_VOICE_SOURCE.DUAL}\`. Reconcile every finding.
- Codex disabled: Claude subagent only, \`[codex-disabled]\`,
  \`source: ${PLANNING_VOICE_SOURCE.SUBAGENT}\`.
- Codex unavailable or unusable: Claude subagent only, \`[codex-unavailable]\`,
  \`source: ${PLANNING_VOICE_SOURCE.SUBAGENT}\`.
- Claude subagent failure or timeout with usable Codex: \`[subagent-unavailable]\`, Codex-only,
  \`source: ${PLANNING_VOICE_SOURCE.CODEX}\`.
- Neither usable: \`[outside-voices-unavailable]\`, \`source: ${PLANNING_VOICE_SOURCE.UNAVAILABLE}\`; continue with the
  completed primary review and never claim outside evidence.

When both outside voices are usable, the same issue raised by both is confirmed; a finding raised
by only one is a disagreement to resolve against the plan and repository evidence. Record
\`consensus_confirmed\` and \`consensus_disagree\`. With one usable outside voice, consensus is N/A
and both consensus counts are zero.`;
}
