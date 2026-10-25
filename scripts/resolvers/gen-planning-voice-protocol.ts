/**
 * @fileoverview 构建规划阶段的独立复核协议和宿主降级规则
 */

import type {BuildContext} from ".";

// 规划独立复核支持的阶段
export const PLANNING_VOICE_PHASES = [
    "plan-review",
    "plan-eng-review",
    "plan-case-review",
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

/**
 * 单个规划复核阶段的输入和挑战说明
 */
interface PhaseSpec {
    label: string;
    baseInputs: string;
    contextualInputs: string;
    challenge: string;
    consensusDimensions?: string;
}

// 各规划复核阶段的证据输入和挑战重点
const PHASES: Record<PlanningVoicePhase, PhaseSpec> = {
    "plan-review": {
        label: "plan review",
        baseInputs: `the full plan, its absolute path, and the repository root`,
        contextualInputs: `the actual premise, alternatives and scope investigation, prior planning summaries available
to this phase, and explicit tensions; do not invent conclusions from the eleven checks that have not run yet`,
        challenge: `Premises stated or assumed? Right problem? Alternatives dismissed too fast?
6-month regret? For each finding, state what is wrong, its severity, and a concrete fix`,
        consensusDimensions: `Premises valid? · Right problem to solve? · Scope calibration correct? ·
Alternatives sufficiently explored? · 6-month trajectory sound?`,
    },
    "plan-eng-review": {
        label: "engineering plan review",
        baseInputs: `the full plan, its absolute path, and the repository root`,
        contextualInputs: `the actual Scope Challenge findings, earlier planning and Case summaries,
and explicit tensions; do not invent findings from the four engineering sections that have not run yet`,
        challenge: `Architecture sound? Coupling? Edge/error paths? Test gaps? Security surface?
Hidden complexity? For each finding, state what is wrong, its severity, and a concrete fix`,
        consensusDimensions: `Architecture sound? · Test coverage sufficient? · Performance risks addressed? ·
Security threats covered? · Error paths handled? · Deployment risk manageable?`,
    },
    "plan-case-review": {
        label: "plan case review",
        baseInputs: `the complete latest strict Plan revision and the same independent CASE candidate body, both exact absolute paths, and the repository root; never obtain CASE from an embedded Plan node`,
        contextualInputs: `only preparation observations, actual decisions, relevant prior planning summaries,
and open questions already available after CASE preparation, save checks, and counter-evidence;
do not invent conclusions from the complete behavioral primary review that follows this pass`,
        challenge: `Does every Then make a testable claim? Does every scenario faithfully express
a requirement from the plan doc? Are there gaps a fresh reader would spot? Check happy-path,
boundary, failure, and invalid-input coverage, and cite the plan evidence for every finding. For each
finding, state what is wrong, its severity, and a concrete fix`,
    },
};

// standalone Plan Review 的封闭证据输入
const STANDALONE_PLAN_REVIEW_PHASE: PhaseSpec = {
    label: "plan review",
    baseInputs: `the latest strict PLAN_TEMP body, complete when its UTF-8 length is at most 30KB or
the same first 30KB at a valid UTF-8 boundary followed by [PLAN TRUNCATED TO FIRST 30KB] when larger;
its exact absolute path; the repository root; and the complete current Plan Direction when one exists`,
    contextualInputs: `not used: either permitted Plan Review attempt receives the same evidence without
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
 * 由 plan-review plan-eng-review plan-case-review 和 autoplan Skills 经各自生成器消费
 * @param ctx 构建上下文
 * @returns 当前宿主的独立复核预检规则
 */
export function genPlanningVoicePreflight(ctx: BuildContext): string {
    if (ctx.skillName === "plan-eng-review" || ctx.skillName === "plan-review") {
        if ((ctx.hostName ?? "claude") === "codex") {
            return "";
        }
        return `### Planning outside-voice preflight

Check \`bun \${PARAX_ROOT}/bin/parax-config.ts get codex_reviews\` once for this review.
If \`disabled\`, skip this entire Outside Voice section. Do not probe, dispatch Claude, or write an outside record.
Print "Outside voice skipped (codex_reviews disabled)." and continue with the primary review's outputs.
Otherwise print one line so the off switch stays discoverable: "Running the outside voice
automatically (standard step). Disable: \`parax-config set codex_reviews disabled\`." Then run
\`bun \${PARAX_ROOT}/bin/parax-codex.ts probe\` once and parse its JSON \`exitCode\`.
Exit 0 makes Codex available; any other result makes it unavailable. Never infer availability from
\`available\` alone. Keep the concrete result for the single external attempt below.`;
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
A failed outside voice never prevents the phase from completing its remaining primary review.`;
}

/**
 * 生成独立 Plan Review 的同证据单份外审规则
 * @param ctx 构建上下文
 * @param spec Plan Review 输入和检查要求
 * @returns 当前宿主的外审执行与失败处理规则
 */
function genPlanReviewVoicePass(ctx: BuildContext, spec: PhaseSpec): string {
    if ((ctx.hostName ?? "claude") === "codex") {
        return "";
    }
    return `<!-- parax-decision:planning-host:claude -->
<!-- parax-decision:planning-phase:plan-review -->
### Plan Review outside voice — one independent result

The current session performs the primary review and is not an Outside Voice. If preflight disabled
this section, do not probe, invoke either reviewer, or write an outside record.

1. Run \`mkdir -p "\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"\`. Use Write, not a shell heredoc,
   to stage one closed-evidence prompt as \`planning-voice-plan-review-closed-<unique>.md\`.
   Retain its exact path as \`OUTSIDE_VOICE_PROMPT_FILE\`. Begin with this filesystem boundary:
   "${FILESYSTEM_BOUNDARY}" Then include ${spec.baseInputs}.
   Keep the same 30KB UTF-8 boundary and supplied evidence for either attempted reviewer.
2. Delimit that evidence with \`<!-- parax-common-base:start -->\` and
   \`<!-- parax-common-base:end -->\`. Require one direct answer to: "${spec.challenge}."
   Focus on what the primary review missed: omitted assumptions, logical gaps, unnecessary
   complexity, unverified feasibility, missing dependencies or sequencing, and whether this is the
   right work to build. Include neither primary-review conclusions nor any other reviewer's output,
   and allow no further review dispatch.
3. If Codex is available, invoke it exactly once; in that same Bash call, first set
   \`OUTSIDE_VOICE_PROMPT_FILE\` to the exact prompt path:
   \`bun \${PARAX_ROOT}/bin/parax-codex.ts run review high < "$OUTSIDE_VOICE_PROMPT_FILE"\`.
   Give this attempt at most 300000ms; use the existing adapter's timeout and a 360000ms Bash
   timeout to wait for its terminal JSON. Only \`status:"ok"\` with non-empty \`agent_text\`
   is usable and gives \`source: codex-only\`. Do not dispatch Claude after a usable Codex result.
4. Only if Codex is unavailable, fails, times out, or returns empty output, dispatch one fresh
   Claude subagent in the foreground using the same prompt from the same file. Give this attempt
   a 300000ms timeout and wait for its actual terminal result. A complete non-empty direct answer
   gives \`source: subagent-only\`. Partial or failed results are not usable. Do not retry either
   reviewer or request a third attempt.
5. Show the complete usable answer and retain the actual source and distinct findings for the
   parent's transaction. There is at most one usable Outside Voice; both consensus counts are zero.
   If neither attempt is usable, report the concrete failures and \`source: unavailable\`,
   continue the primary review and persist no Outside Voice record. Do not invent evidence.
6. Keep the prompt until the attempted calls finish and their findings have been handled, then
   remove it. Report cleanup failure without erasing completed evidence.

Every substantive finding needs the user's decision. An external opinion is evidence, not permission
to modify the Plan.`;
}

/**
 * 生成指定规划阶段的独立复核执行规则
 *
 * 由 plan-review plan-eng-review plan-case-review 和 autoplan Skills 经各自生成器消费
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
   Include the latest strictly read \`PLAN_TEMP\` body, complete when its UTF-8 length is at most 30KB or
   the first 30KB at a valid UTF-8 boundary followed by [PLAN TRUNCATED TO FIRST 30KB] when larger,
   its absolute path, and the repository root.
   Do not include Plan Direction, primary-review conclusions, or another reviewer's output.
   Ask: "${spec.challenge}." Focus on omitted assumptions, logical gaps, unnecessary complexity,
   unverified feasibility, missing dependencies or sequencing, and whether this is the right work to build.
   Require concrete findings with evidence, not a repeat of the primary review, and no further reviewer dispatch.
2. If Codex is available, run exactly once; in that same Bash call, first set
   \`OUTSIDE_VOICE_PROMPT_FILE\` to the exact prompt path:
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

${phase === "plan-case-review" ? "Use these observations in the subsequent complete behavioral primary review; this pass does not finish it.\n\n" : ""}Report the findings as a single-host review with \`Cross-model: N/A\`. Do not claim dual-voice,
outside-model, or consensus evidence. Include the literal line \`source: ${PLANNING_VOICE_SOURCE.UNAVAILABLE}\`
in the final report and retain that value with \`consensus_confirmed: 0\` and
\`consensus_disagree: 0\` in any caller-owned audit.`;
    }

    return `<!-- parax-decision:planning-host:claude -->
<!-- parax-decision:planning-phase:${phase} -->
### ${spec.label} — blind and contextual outside voices

${phase === "plan-case-review"
        ? "CASE preparation, save checks, and counter-evidence precede this pass; the complete behavioral primary review follows it. The blind reviewer receives no primary-session analysis. Contextual Codex receives only observations, decisions, and open questions already available now, not invented primary-review conclusions."
        : "The inline work is the primary review. The two outside voices use intentionally different context:\nthe Claude subagent is blind to this session's analysis, while Codex receives the investigation already\ndone in this phase and the applicable prior-phase material, not invented conclusions from checks that\nhave not run yet."}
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
   reviewing the evidence. Wait for the attempt to return or fail before continuing. Only a complete,
   non-empty Claude result is usable.
   **Hard ordering gate:** Do not write or prepare the contextual prompt before the foreground blind
   Agent tool result has returned. Sharing a common-base block does not permit writing both prompt
   files up front.
5. When preflight made Codex available, write
   \`planning-voice-${phase}-contextual-<unique>.md\` with the same unique suffix and retain its exact
   path for \`CONTEXTUAL_PROMPT_FILE\` below. Label it
   \`perspective: contextual\`, copy that marked common-base block byte-for-byte, then append a
   \`## Contextual Review Context\` section containing ${spec.contextualInputs}. Preserve the
   ${phase === "plan-case-review" ? "available preparation observations, decisions, open questions, and prior summaries" : "existing investigation of this phase and prior summaries"} accurately; if one does not exist, say so.
   Do not include the blind reviewer's output in the contextual prompt.
6. When preflight made Codex available, feed stdin from the contextual prompt; in that same Bash call,
   first set \`CONTEXTUAL_PROMPT_FILE\` to that exact path:
   \`CODEX_TIMEOUT_MS=600000 bun \${PARAX_ROOT}/bin/parax-codex.ts run review high < "$CONTEXTUAL_PROMPT_FILE"\`.
   Bash timeout 720000 — above the adapter's 600000ms clock. Parse the returned JSON: only
   \`status:"ok"\` with non-empty \`agent_text\` is a usable Codex result.
7. Keep both prompt files until both attempted calls and their evidence have been recorded, then
   remove them. A cleanup failure must be reported but does not erase completed evidence.

Use exactly these result states:

- Both usable: \`source: ${PLANNING_VOICE_SOURCE.DUAL}\`. Only now perform dual-voice synthesis.
- Codex disabled, with a usable blind Claude result: \`[codex-disabled]\`,
  \`source: ${PLANNING_VOICE_SOURCE.SUBAGENT}\`.
- Codex unavailable or unusable, with a usable blind Claude result: \`[codex-unavailable]\`,
  \`source: ${PLANNING_VOICE_SOURCE.SUBAGENT}\`.
- No usable Claude subagent result (failure, timeout, empty or partial output) with usable contextual Codex:
  \`[subagent-unavailable]\`, Codex-only, \`source: ${PLANNING_VOICE_SOURCE.CODEX}\`.
- Neither usable, including Codex disabled or unavailable while Claude has no usable result:
  \`[outside-voices-unavailable]\`, \`source: ${PLANNING_VOICE_SOURCE.UNAVAILABLE}\`; continue with the
  ${phase === "plan-case-review" ? "subsequent complete behavioral primary review, state that no outside opinion was obtained, and do not claim that the primary review is already complete" : "phase, keep the primary-review results obtained so far, and never invent outside evidence"}.

${spec.consensusDimensions === undefined
        ? `When both outside voices are usable, compare their findings as complementary perspectives, not as
same-input votes. The same issue raised from both intentionally different context sets is
\`CONFIRMED\`; a finding raised by only one is \`DISAGREE\` until resolved against the complete
artifact and repository evidence. The synthesis table must label the blind and contextual inputs
and state that they had intentionally different context. Record \`consensus_confirmed\` and
\`consensus_disagree\`.`
        : `Present each usable outside output in full under its own header: Codex under
\`CODEX SAYS (${spec.label} — contextual review)\` and the blind Claude subagent under
\`CLAUDE SUBAGENT (${spec.label} — blind review)\`; with one usable voice, present that one. When
both outside voices are usable, then build the consensus table only after both have returned,
with one row per fixed dimension: ${spec.consensusDimensions} For each dimension record each voice's
judgment from its own output: \`CONFIRMED\` when the two judgments agree, \`DISAGREE\` when they
differ (a taste decision). A critical finding raised by only one voice is still flagged. The table
must label the blind and contextual inputs and state that they had intentionally different context.
Record \`consensus_confirmed\` as the number of CONFIRMED dimensions and \`consensus_disagree\` as
the number of DISAGREE dimensions.`} With one usable outside voice, consensus is N/A and both counts are zero.`;
}
