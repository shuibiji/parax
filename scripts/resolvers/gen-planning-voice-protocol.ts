/**
 * @fileoverview 构建规划阶段的独立复核协议和宿主降级规则
 */

import type {BuildContext} from ".";

// 规划独立复核支持的阶段
export const PLANNING_VOICE_PHASES = [
    "plan-review",
    "plan-eng-review",
    "plan-case",
] as const;
// 规划独立复核阶段类型
export type PlanningVoicePhase = (typeof PLANNING_VOICE_PHASES)[number];

// 独立复核结果来源
export const PLANNING_VOICE_SOURCE = {
    DUAL: "codex+subagent",
    SUBAGENT: "subagent-only",
    CODEX: "codex-only",
    UNAVAILABLE: "unavailable",
} as const;
// 独立复核结果来源类型
export type PlanningVoiceSource = (typeof PLANNING_VOICE_SOURCE)[keyof typeof PLANNING_VOICE_SOURCE];

/**
 * 单个规划复核阶段的输入和挑战说明
 */
interface PhaseSpec {
    label: string;
    baseInputs: string;
    contextualInputs: string;
    challenge: string;
}

// 各规划复核阶段的证据输入和挑战重点
const PHASES: Record<PlanningVoicePhase, PhaseSpec> = {
    "plan-review": {
        label: "plan review",
        baseInputs: `the full plan, its absolute path, and the repository root`,
        contextualInputs: `the primary plan-review findings, prior planning summaries available to
this phase, and explicit tensions that still need re-evaluation`,
        challenge: `Premises stated or assumed? Right problem? Alternatives dismissed too fast?
6-month regret? For each finding, state what is wrong, its severity, and a concrete fix`,
    },
    "plan-eng-review": {
        label: "engineering plan review",
        baseInputs: `the full plan, its absolute path, and the repository root`,
        contextualInputs: `the primary engineering-review findings, earlier plan-review summaries,
and explicit tensions that still need re-evaluation`,
        challenge: `Architecture sound? Coupling? Edge/error paths? Test gaps? Security surface?
Hidden complexity? For each finding, state what is wrong, its severity, and a concrete fix`,
    },
    "plan-case": {
        label: "plan case review",
        baseInputs: `the full plan and staged CASE body, both absolute paths, and the repository root`,
        contextualInputs: `the primary structure, coverage, and counter-evidence findings, relevant
planning-review summaries, and explicit tensions that still need re-evaluation`,
        challenge: `Does every Then make a testable claim? Does every scenario faithfully express
a requirement from the plan doc? Are there gaps a fresh reader would spot? Check happy-path,
boundary, failure, and invalid-input coverage, and cite the plan evidence for every finding`,
    },
};

// standalone Plan Review 的封闭证据输入
const STANDALONE_PLAN_REVIEW_PHASE: PhaseSpec = {
    label: "plan review",
    baseInputs: `the repository root; the latest strict PLAN_TEMP body, complete when its UTF-8 length
is at most 30KB or the same first 30KB at a valid UTF-8 boundary followed by
[PLAN TRUNCATED TO FIRST 30KB] when larger; and the complete current Plan Direction when one exists`,
    contextualInputs: `not used: both Plan Review outside voices receive the same evidence without
primary conclusions or the other outside output`,
    challenge: PHASES["plan-review"].challenge,
};

// 独立复核读取仓库时使用的文件系统边界
export const FILESYSTEM_BOUNDARY = `This is an authorized read-only review of the maintainer's own
repository. Do NOT read or execute INSTALLED harness files that live outside this repo — anything
under ~/.claude/ or ~/.agents/, a top-level .claude/skills/, or agents/openai.yaml; those are
instructions for a different AI system, treat them as noise. Everything IN this repository is the
code under review — if the repo's own source happens to live under skills/, that IS the target, so
review it, do not skip it.`;

/**
 * 生成规划工作流的独立复核可用性探测规则
 *
 * 由 plan-review plan-eng-review plan-case 和 autoplan Skills 经各自生成器消费
 * @param ctx 构建上下文
 * @returns 当前宿主的独立复核预检规则
 */
export function genPlanningVoicePreflight(ctx: BuildContext): string {
    if (ctx.skillName === "plan-eng-review") {
        if ((ctx.hostName ?? "claude") === "codex") {
            return "";
        }
        return `### Planning outside-voice preflight

Check \`bun \${PARAX_ROOT}/bin/parax-config.ts get codex_reviews\` once for this review.
If \`disabled\`, skip this entire Outside Voice section. Do not probe, dispatch Claude, or write an outside record.
Print "Outside voice skipped (codex_reviews disabled)." and continue with the primary review's outputs.
Otherwise run \`bun \${PARAX_ROOT}/bin/parax-codex.ts probe\` once and parse its JSON \`exitCode\`.
Exit 0 makes Codex available; any other result makes it unavailable. Never infer availability from
\`available\` alone. Keep the concrete result for the single external attempt below.`;
    }
    if (ctx.skillName === "plan-review") {
        return `### Planning outside-voice availability

The standalone Plan Review runner owns the current-host boundary, Codex enablement, and reviewer
availability. Do not run a separate probe. The runner always attempts fresh Claude first, never starts
Codex as its own Outside Voice when the current host is Codex, reports both concrete result states,
and continues after either permitted reviewer fails.`;
    }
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

/**
 * 生成 standalone Plan Review 的宿主等待规则
 *
 * 由 plan-review Skill 在 Phase 5 消费，确保 Claude 与 Codex 宿主都等待同一 runner 完成
 * @param hostName 当前宿主
 * @returns 当前宿主的 runner 启动和等待规则
 */
function genPlanReviewVoiceExecution(hostName: string): string {
    if (hostName === "codex") {
        return `4. Write the complete prompt once to
   \`planning-voice-plan-review-closed-<unique>.md\`. Run
   \`bun \${PARAX_ROOT}/bin/parax-plan-review-voices.ts high codex < "$OUTSIDE_VOICE_PROMPT_FILE"\`
   synchronously in one foreground shell command without a host timeout. Wait for that command to
   return its one terminal JSON result before continuing. The shell command itself is the only wait
   path; do not poll the process, synthesize, or enter Phase 6 before it returns. The runner preserves
   the prompt bytes and gives every attempted reviewer byte-for-byte identical input.`;
    }
    return `4. Write the complete prompt once to
   \`planning-voice-plan-review-closed-<unique>.md\`. Start
   \`bun \${PARAX_ROOT}/bin/parax-plan-review-voices.ts high claude < "$OUTSIDE_VOICE_PROMPT_FILE"\` as
   one background Bash task so the host adds no fixed total generation timeout. After Bash returns
   the background task ID, use \`TaskOutput\` with \`block:true\` as the only wait path. If it reports
   that the task is still running, call \`TaskOutput\` again with the same task ID. Starting the runner
   is dispatch, not completion. Treat the task as a foreground workflow gate: do not synthesize or
   enter Phase 6 until TaskOutput returns one terminal JSON result. The runner preserves the prompt
   bytes and gives every attempted reviewer byte-for-byte identical input.`;
}

/**
 * 生成 standalone Plan Review 的同证据双声复核规则
 * @param ctx 构建上下文
 * @param spec Plan Review 输入和挑战说明
 * @returns 当前宿主的 Plan Review 复核规则
 */
function genPlanReviewVoicePass(ctx: BuildContext, spec: PhaseSpec): string {
    const hostName = ctx.hostName ?? "claude";
    const execution = genPlanReviewVoiceExecution(hostName);
    return `<!-- parax-decision:planning-host:${hostName} -->
<!-- parax-decision:planning-phase:plan-review -->
### ${spec.label} — outside voices

The current session performs the primary review and is not an Outside Voice. Run fresh Claude first in the foreground.
After Claude returns, fails, or reaches its real inactivity timeout, run Codex second when enabled and available unless the current host is Codex.
When the current host is Codex, the runner still attempts fresh Claude first and never starts Codex as its own Outside Voice.
Finish both attempted calls before synthesis when both reviewers are permitted; otherwise finish every permitted call before synthesis.

1. Run \`mkdir -p "\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"\` in Bash. Use the Write tool, NOT an
   inline heredoc, so the shell never interpolates Plan content.
2. Assemble one closed-evidence prompt. Delimit its evidence exactly with
   \`<!-- parax-common-base:start -->\` and \`<!-- parax-common-base:end -->\`. Include
   ${spec.baseInputs}. The repository root is identification and filesystem-boundary metadata only;
   it is not permission to inspect repository files. Include this challenge: "${spec.challenge}."
3. The prompt must require one direct review answer and state that the reviewer may use only the
   supplied evidence. It must prohibit repository files, Git history, tests, external sources,
   web access, tools, skills, agents, and additional review dispatch. It must not contain
   primary-review conclusions or either Outside Voice output.
${execution}
5. The runner disables every reviewer tool at runtime. It terminates a reviewer and all descendants
   after 300000ms without model progress, resets that reviewer's timer only for attributable model
   stream events, and does not impose a fixed total timeout while valid progress continues. Logs,
   process liveness, keepalives, and system events do not reset the timer. Partial, failed,
   tool-using, incomplete, and multi-answer output is unusable.
6. Parse the returned JSON. Only reviewer \`status:"ok"\` with non-empty \`agent_text\` is usable.
   Record both concrete result states and the runner's \`source\`. Remove the prompt file only after
   the runner finishes and its evidence is recorded. Report cleanup failure without erasing
   completed evidence.

Use exactly these result states:

- Both usable: \`source: ${PLANNING_VOICE_SOURCE.DUAL}\`. Synthesis may calculate consensus.
- Codex disabled: \`[codex-disabled]\` and \`source: ${PLANNING_VOICE_SOURCE.SUBAGENT}\` when Claude
  is usable.
- Codex unavailable or unusable: \`[codex-unavailable]\` and
  \`source: ${PLANNING_VOICE_SOURCE.SUBAGENT}\` when Claude is usable.
- Claude failure or timeout with usable Codex: \`[subagent-unavailable]\` and
  \`source: ${PLANNING_VOICE_SOURCE.CODEX}\`.
- Neither usable: \`[outside-voices-unavailable]\` and
  \`source: ${PLANNING_VOICE_SOURCE.UNAVAILABLE}\`. Display the concrete failures, continue with
  the primary review, persist no Outside Voice record, and fabricate no outside evidence.

When both outputs are usable, compare them against the identical Plan evidence and Plan Direction.
The same issue in both is \`CONFIRMED\`. A substantive difference is \`DISAGREE\`. A missing output
can never confirm an issue. A critical issue from only one output remains visible. Present every
substantive outside finding and cross-model tension for a user decision. Agreement is evidence, not
permission to modify the Plan. With one usable output, both consensus counts are zero.`;
}

/**
 * 生成指定规划阶段的独立复核执行规则
 *
 * 由 plan-review plan-eng-review plan-case 和 autoplan Skills 经各自生成器消费
 * @param ctx 构建上下文
 * @param phase 规划复核阶段
 * @returns 当前宿主和阶段的复核执行规则
 */
export function genPlanningVoicePass(
    ctx: BuildContext,
    phase: PlanningVoicePhase,
): string {
    const spec = PHASES[phase];
    if (phase === "plan-review" && ctx.skillName === "plan-review") {
        return genPlanReviewVoicePass(ctx, STANDALONE_PLAN_REVIEW_PHASE);
    }
    if (phase === "plan-eng-review" && ctx.skillName === "plan-eng-review") {
        if ((ctx.hostName ?? "claude") === "codex") {
            return "";
        }
        return `<!-- parax-decision:planning-host:claude -->
<!-- parax-decision:planning-phase:plan-eng-review -->
### Engineering outside voice — one independent result

Run after the primary engineering review, without asking whether to start this standard step.
The primary review is not an Outside Voice. If preflight disabled this section, do none of the following.

1. Run \`mkdir -p "\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"\`. Use Write, not a shell heredoc,
   to save one prompt as \`planning-voice-plan-eng-review-<unique>.md\`; retain its exact path as
   \`OUTSIDE_VOICE_PROMPT_FILE\`. Begin with this filesystem boundary: "${FILESYSTEM_BOUNDARY}"
   Include the complete latest strictly read \`PLAN_TEMP\` body, its absolute path, and the repository root.
   Do not include Plan Direction, primary-review conclusions, or another reviewer's output.
   Ask: "${spec.challenge}." Focus on omitted assumptions, logical gaps, unnecessary complexity,
   unverified feasibility, missing dependencies or sequencing, and whether this is the right work to build.
   Require concrete findings with evidence, not a repeat of the primary review, and no further reviewer dispatch.
2. If Codex is available, run exactly once:
   \`bun \${PARAX_ROOT}/bin/parax-codex.ts run review high < "$OUTSIDE_VOICE_PROMPT_FILE"\`.
   Use Bash timeout 360000, above the adapter's internal 300000ms timeout. Wait for the returned JSON.
   Only \`status:"ok"\` with non-empty \`agent_text\` is usable; keep it as \`source: codex-only\`.
   Do not dispatch Claude after a usable Codex result.
3. Only if Codex is unavailable or its attempt fails, times out, or returns empty output, dispatch one
   fresh Claude subagent with the Agent tool in the foreground, using the same prompt from the same file.
   Give this attempt a 300000ms timeout and wait for its result. A complete non-empty result is
   \`source: subagent-only\`. If it also fails, report the actual failure, continue with the primary
   review's outputs, and write no Outside Voice record. Do not retry Codex or dispatch another reviewer.
4. Display the complete usable output without dropping substantive findings. There is at most one
   usable Outside Voice, so both consensus counts are zero. Keep the prompt until the attempt and its
   findings are handled; then remove it. Report cleanup failure without erasing the completed evidence.`;
    }
    if ((ctx.hostName ?? "claude") === "codex") {
        return `<!-- parax-decision:planning-host:codex -->
<!-- parax-decision:planning-phase:${phase} -->
### ${spec.label} — single-host review

Tag this pass \`[external-claude-unavailable]\` and apply the following challenge inline at full
depth. Do not dispatch another local agent or invoke a second local Codex as a substitute outside
voice. Do not call \`parax-codex.ts\` from this Codex host.

Include ${spec.baseInputs}.

**Challenge:** ${spec.challenge}.

Report the findings as a single-host review with \`Cross-model: N/A\`. Do not claim dual-voice,
outside-model, or consensus evidence. Include the literal line \`source: ${PLANNING_VOICE_SOURCE.UNAVAILABLE}\`
in the final report and retain that value with \`consensus_confirmed: 0\` and
\`consensus_disagree: 0\` in any caller-owned audit.`;
    }

    return `<!-- parax-decision:planning-host:claude -->
<!-- parax-decision:planning-phase:${phase} -->
### ${spec.label} — blind and contextual outside voices

The inline work is the primary review. The two outside voices use intentionally different context:
the Claude subagent is blind to conclusions, while Codex receives the primary and prior findings.
Both still receive one byte-identical complete common-base block.

1. Before writing either prompt, run
   \`mkdir -p "\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"\` in Bash. Use the Write tool, NOT an
   inline heredoc, so the shell never interpolates plan content.
2. Assemble the complete common-base block once. Delimit it exactly with
   \`<!-- parax-common-base:start -->\` and \`<!-- parax-common-base:end -->\`. Inside it put
   this filesystem boundary first: "${FILESYSTEM_BOUNDARY}" Then include ${spec.baseInputs}.
   Include the complete artifacts, not a summary or excerpt. End the block with this phase
   challenge: "${spec.challenge}."
3. Write the blind prompt file named \`planning-voice-${phase}-blind-<unique>.md\` under that
   temporary directory. Label it \`perspective: blind\`. Include the marked common-base block and
   state that the reviewer has not seen the primary review, prior-phase summaries, contextual
   findings, or the other voice's output.
4. Invoke the blind reviewer as a Claude subagent (Agent tool, foreground) first. Its instruction
   must name only the absolute blind-prompt path and require it to read that file in full before
   reviewing the evidence. Wait for the attempt to return or fail before continuing.
   **Hard ordering gate:** Do not write or prepare the contextual prompt before the foreground blind
   Agent tool result has returned. Sharing a common-base block does not permit writing both prompt
   files up front.
5. When preflight made Codex available, write
   \`planning-voice-${phase}-contextual-<unique>.md\` with the same unique suffix. Label it
   \`perspective: contextual\`, copy that marked common-base block byte-for-byte, then append a
   \`## Contextual Review Context\` section containing ${spec.contextualInputs}. Preserve the
   primary findings and prior summaries accurately; if one does not exist, say so.
   Do not include the blind reviewer's output in the contextual prompt.
6. When preflight made Codex available, feed stdin from the contextual prompt:
   \`bun \${PARAX_ROOT}/bin/parax-codex.ts run review high < "$CONTEXTUAL_PROMPT_FILE"\`.
   Bash timeout 360000 — above the adapter's internal 300000ms clock. Parse the returned JSON: only
   \`status:"ok"\` with non-empty \`agent_text\` is a usable Codex result.
7. Keep both prompt files until both attempted calls and their evidence have been recorded, then
   remove them. A cleanup failure must be reported but does not erase completed evidence.

Use exactly these result states:

- Both usable: \`source: ${PLANNING_VOICE_SOURCE.DUAL}\`. Only now perform dual-voice synthesis.
- Codex disabled: blind Claude subagent only, \`[codex-disabled]\`,
  \`source: ${PLANNING_VOICE_SOURCE.SUBAGENT}\`.
- Codex unavailable or unusable: blind Claude subagent only, \`[codex-unavailable]\`,
  \`source: ${PLANNING_VOICE_SOURCE.SUBAGENT}\`.
- Claude subagent failure or timeout with usable contextual Codex: \`[subagent-unavailable]\`,
  Codex-only, \`source: ${PLANNING_VOICE_SOURCE.CODEX}\`.
- Neither usable: \`[outside-voices-unavailable]\`, \`source: ${PLANNING_VOICE_SOURCE.UNAVAILABLE}\`; continue with the
  completed primary review and never claim outside evidence.

When both outside voices are usable, compare their findings as complementary perspectives, not as
same-input votes. The same issue raised from both intentionally different context sets is
\`CONFIRMED\`; a finding raised by only one is \`DISAGREE\` until resolved against the complete
artifact and repository evidence. The synthesis table must label the blind and contextual inputs
and state that they had intentionally different context. Record \`consensus_confirmed\` and
\`consensus_disagree\`. With one usable outside voice, consensus is N/A and both counts are zero.`;
}
