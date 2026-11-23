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
    consensusDimensions: string;
}

// 各规划复核阶段的证据输入和挑战重点
const PHASES: Record<PlanningVoicePhase, PhaseSpec> = {
    "plan-review": {
        label: "plan review",
        baseInputs: `the complete latest strict Plan revision, its exact absolute path, and the repository root`,
        contextualInputs: `the actual premise, alternatives and scope investigation, prior planning summaries available
to this phase, and explicit tensions; do not invent conclusions from the eleven checks that have not run yet`,
        challenge: `Premises stated or assumed? Right problem? Alternatives dismissed too fast?
6-month regret? For each finding, state what is wrong, its severity, and a concrete fix`,
        consensusDimensions: `Premises valid? · Right problem to solve? · Scope calibration correct? ·
Alternatives sufficiently explored? · 6-month trajectory sound?`,
    },
    "plan-eng-review": {
        label: "engineering plan review",
        baseInputs: `the complete latest strict Plan revision, its exact absolute path, and the repository root`,
        contextualInputs: `the actual Scope Challenge findings, available summaries from earlier planning and Case reviews,
and explicit tensions; do not invent findings from the four engineering sections that have not run yet`,
        challenge: `Architecture sound? Coupling? Edge/error paths? Test gaps? Security surface?
Hidden complexity? For each finding, state what is wrong, its severity, and a concrete fix`,
        consensusDimensions: `Architecture sound? · Test coverage sufficient? · Performance risks addressed? ·
Security threats covered? · Error paths handled? · Deployment risk manageable?`,
    },
    "plan-case-review": {
        label: "plan case review",
        baseInputs: `the complete latest strict Plan revision and the same independent CASE candidate body, both exact absolute paths, and the repository root; never obtain CASE from an embedded Plan node`,
        contextualInputs: `only preparation observations, actual decisions, and open questions already available after CASE preparation, save checks, and counter-evidence;
do not invent conclusions from the complete behavioral primary review that follows this pass`,
        challenge: `Does every Then make a testable claim? Does every scenario faithfully express
a requirement from the plan doc? Are there gaps a fresh reader would spot? Check the happy path and any applicable boundary,
failure, or invalid-input cases. Cite the plan evidence for every finding. For each
finding, state what is wrong, its severity, and a concrete fix. For each of these four check groups,
give an explicit judgment and its evidence; if evidence is insufficient, say that the group cannot be judged`,
        consensusDimensions: `Then testability · Fidelity to Plan requirements · Omissions visible to a fresh reader ·
Happy-path and applicable boundary/failure/invalid-input coverage`,
    },
};

/**
 * 单份外审在两个单独运行的评审里各自不同的部分
 */
interface SingleVoiceSpec {
    title: string;
    intro: string;
    promptFile: string;
    inputs: string;
    exclude: string;
    closing: string;
}

// 单独运行的 Plan Review 和工程评审各自的单份外审设置
const SINGLE_VOICES: Record<"plan-review" | "plan-eng-review", SingleVoiceSpec> = {
    "plan-review": {
        title: "Plan Review outside voice",
        intro: `Prepare the outside review prompt after all sections of the primary review are complete.
The current session performs the primary review and is not an Outside Voice. If preflight skipped
this section, do not probe, invoke either reviewer, or write an outside record.`,
        promptFile: "planning-voice-plan-review-closed-<unique>.md",
        inputs: `the latest strict PLAN_TEMP body, complete when its UTF-8 length is at most 30KB or
the same first 30KB at a valid UTF-8 boundary followed by [PLAN TRUNCATED TO FIRST 30KB] when larger;
its exact absolute path; the repository root; and the complete current Plan Direction when one exists`,
        exclude: "primary-review conclusions or another reviewer's output",
        closing: `

When an outside opinion is available, report agreement without reopening settled decisions. Ask the
user about any substantive disagreement that remains open. Wait for the user's decision before resolving
that disagreement. Apply an outside recommendation to the Plan only if the user has explicitly approved that change.`,
    },
    "plan-eng-review": {
        title: "Engineering outside voice",
        intro: `Run after the primary engineering review, without asking whether to start this standard step.
The primary review is not an Outside Voice. If preflight skipped this section, do none of the following.`,
        promptFile: "planning-voice-plan-eng-review-<unique>.md",
        inputs: `the latest strictly read \`PLAN_TEMP\` body, complete when its UTF-8 length is at most 30KB or
the first 30KB at a valid UTF-8 boundary followed by [PLAN TRUNCATED TO FIRST 30KB] when larger,
its absolute path, and the repository root`,
        exclude: "Plan Direction, primary-review conclusions, or another reviewer's output",
        closing: "",
    },
};

// 独立复核读取仓库时使用的文件系统边界
export const FILESYSTEM_BOUNDARY = `Review the maintainer's repository in read-only mode. Do not read or execute
installed assistant files under ~/.claude/ or ~/.agents/, or at .claude/skills/ or agents/openai.yaml
at the repository root. Review the repository's own source, including its skills/ directory.`;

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

Check \`bun "\${PARAX_ROOT}/bin/parax-config.ts" get codex_reviews\` once for this review.
If \`disabled\`, skip this entire Outside Voice section. Do not probe, dispatch Claude, or write an outside record.
Print "Outside voice skipped (codex_reviews disabled). Re-enable: \`bun "\${PARAX_ROOT}/bin/parax-config.ts" set codex_reviews enabled\`." and continue with the primary review's outputs.
If the configuration read fails, report the diagnostic and skip this entire Outside Voice section.
Continue with the primary review without probing, dispatching a reviewer, or writing an outside record.
If the command returns \`enabled\`, print: "Running the outside voice automatically (standard step). Disable: \`bun "\${PARAX_ROOT}/bin/parax-config.ts" set codex_reviews disabled\`." Then run
\`bun "\${PARAX_ROOT}/bin/parax-codex.ts" probe\` once and parse its JSON \`exitCode\`.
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
Check \`bun "\${PARAX_ROOT}/bin/parax-config.ts" get codex_reviews\` first.

- If \`disabled\`, do not probe or invoke Codex. Keep the Claude subagent only, tag
  \`[codex-disabled]\`, and print "Codex off (codex_reviews disabled). Re-enable:
  \`bun "\${PARAX_ROOT}/bin/parax-config.ts" set codex_reviews enabled\`."
- If the configuration read fails, report the diagnostic and keep the blind Claude review. Skip the
  Codex probe and call; use \`[codex-unavailable]\`.
- If the command returns \`enabled\`, run \`bun "\${PARAX_ROOT}/bin/parax-codex.ts" probe\` once and parse its JSON
  \`exitCode\`. Exit 0 makes Codex available; every other result makes it unavailable and requires
  \`[codex-unavailable]\`. Never infer availability from the \`available\` field alone.

Retain the switch and probe result for every later planning outside-voice pass in this workflow.
A failed outside voice never prevents the phase from completing its remaining primary review.`;
}

/**
 * 生成单独运行的 Plan Review 和工程评审共用的单份外审规则
 * @param ctx 构建上下文
 * @param phase 单份外审所在的评审
 * @returns 当前宿主的外审执行与失败处理规则
 */
function genSingleVoicePass(ctx: BuildContext, phase: "plan-review" | "plan-eng-review"): string {
    if ((ctx.hostName ?? "claude") === "codex") {
        return "";
    }
    const voice = SINGLE_VOICES[phase];
    return `### ${voice.title} — one independent result

${voice.intro}

1. Run \`mkdir -p "\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"\`. Assemble one prompt for either reviewer.
   Begin with this filesystem boundary: "${FILESYSTEM_BOUNDARY}"
   Then include ${voice.inputs}. Do not include ${voice.exclude}.
   Require one direct answer to: "${PHASES[phase].challenge}." Focus on what the primary review
   missed: omitted assumptions, logical gaps, unnecessary complexity, unverified feasibility, missing
   dependencies or sequencing, and whether this is the right work to build. Require concrete findings
   with evidence, not a repeat of the primary review, and allow no further review dispatch.
2. Use Write, not a shell heredoc, to save the complete prompt as \`${voice.promptFile}\` in that
   directory. Retain its absolute path as \`OUTSIDE_VOICE_PROMPT_FILE\`. If you cannot create the
   directory, read the required Plan, or save or open the shared prompt, report the error and take
   the no-result path in step 5. Both reviewers need that same input.
3. If Codex is available, invoke it exactly once; in that same Bash call, first set
   \`OUTSIDE_VOICE_PROMPT_FILE\` to the exact prompt path:
   \`CODEX_TIMEOUT_MS=300000 bun "\${PARAX_ROOT}/bin/parax-codex.ts" run review high < "$OUTSIDE_VOICE_PROMPT_FILE"\`.
   Give this attempt at most 300000ms; use the existing adapter's timeout and a 360000ms Bash
   timeout to wait for its terminal JSON. Only \`status:"ok"\` with non-empty \`agent_text\`
   is usable and gives \`source: codex-only\`. Do not dispatch Claude after a usable Codex result.
4. Only if Codex is unavailable or its attempt fails, times out, or returns empty output, dispatch one
   fresh Claude subagent with the Agent tool. Set \`run_in_background: false\`. Give Claude the absolute path
   of the same prompt file (\`OUTSIDE_VOICE_PROMPT_FILE\`) and instruct it to read the file in full before reviewing the Plan.
   Give this attempt a 300000ms timeout and wait for its actual terminal result. A complete non-empty
   direct answer gives \`source: subagent-only\`. Partial or failed results are not usable. Do not retry
   either reviewer or request a third attempt.
5. Show the complete usable answer and name the reviewer who supplied it. If Claude supplied it and
   the fallback has not already been explained, give the reason from the original Codex probe or call.
   Retain the actual source and distinct findings for the parent's transaction. Do not drop substantive findings. There is at most one usable Outside Voice;
   both consensus counts are zero. If neither attempt is usable, report the concrete failures and
   \`source: unavailable\`, continue with the primary review's outputs, and write no Outside Voice
   record. Do not invent evidence.
6. Keep the prompt until the attempted calls finish and their findings have been handled, then
   remove it if it was created. Report cleanup failure without erasing completed evidence.${voice.closing}`;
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
    if ((phase === "plan-review" || phase === "plan-eng-review") && ctx.skillName === phase) {
        return genSingleVoicePass(ctx, phase);
    }
    if ((ctx.hostName ?? "claude") === "codex") {
        return `### ${spec.label} — single-host review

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

    // 两路复核都要回答本阶段汇总时比较的问题
    const challenge = phase === "plan-case-review" ? spec.challenge
        : `Give a judgment on each dimension: ${spec.consensusDimensions} ${spec.challenge}`;
    // 共识表每一行的统计单位
    const comparisonUnit = phase === "plan-case-review" ? "check group" : "dimension";
    return `### ${spec.label} — blind and contextual outside voices

${phase === "plan-case-review"
        ? "CASE preparation, save checks, and counter-evidence precede this pass; the complete behavioral primary review follows it. The blind reviewer receives no primary-session analysis. Contextual Codex receives only observations, decisions, and open questions already available now, not invented primary-review conclusions."
        : "The inline work is the primary review. The two outside voices use intentionally different context:\nthe Claude subagent is blind to this session's analysis, while Codex receives the investigation already\ndone in this phase and the applicable prior-phase material, not invented conclusions from checks that\nhave not run yet."}
Both still receive one byte-identical complete common-base block.

1. Before writing either prompt, run
   \`mkdir -p "\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"\` in Bash. Use the Write tool, NOT an
   inline heredoc, so the shell never interpolates plan content. If directory creation fails, report
   the error and use the result for two unavailable voices below; neither prompt can be saved.
2. Assemble the complete common-base block once. Delimit it exactly with
   \`<!-- parax-common-base:start -->\` and \`<!-- parax-common-base:end -->\`. Inside it put
   this filesystem boundary first: "${FILESYSTEM_BOUNDARY}" Then include ${spec.baseInputs}.
   Include the complete artifacts, not a summary or excerpt. End the block with this phase
   challenge: "${challenge}." If a required artifact cannot be read, report that error and
   skip both calls; both reviewers need the complete block.
3. Write the blind prompt file named \`planning-voice-${phase}-blind-<unique>.md\` under that
   temporary directory. Label it \`perspective: blind\`. Include the marked common-base block and
   state that the reviewer has not seen the primary review, prior-phase summaries, contextual
   findings, or the other voice's output. If the blind prompt cannot be saved, report the error and
   go straight to step 5 with the common block.
4. Invoke the blind reviewer as a Claude subagent (Agent tool, foreground) first. Set \`run_in_background: false\`. Its
   instruction must name only the absolute blind-prompt path and require it to read that file in full before
   reviewing the evidence. Wait for the attempt to return or fail before continuing. Only a complete,
   non-empty Claude result is usable. If the blind reviewer reports a prompt read error, report that error and continue to step 5.
   Do not write or prepare the contextual prompt while the blind call is still running.
5. When preflight made Codex available, write
   \`planning-voice-${phase}-contextual-<unique>.md\` in the same directory, with the same unique suffix. Retain its exact
   path for \`CONTEXTUAL_PROMPT_FILE\` below. Label it
   \`perspective: contextual\`, copy that marked common-base block byte-for-byte, then append a
   \`## Contextual Review Context\` section containing ${spec.contextualInputs}.
   Do not include the blind reviewer's output in the contextual prompt.
6. If saving or opening this prompt for input fails, report the error and keep any usable blind result.
   When Codex is available and the prompt was saved, feed stdin from the contextual prompt; in that same Bash call,
   first set \`CONTEXTUAL_PROMPT_FILE\` to that exact path:
   \`CODEX_TIMEOUT_MS=600000 bun "\${PARAX_ROOT}/bin/parax-codex.ts" run review high < "$CONTEXTUAL_PROMPT_FILE"\`.
   If the host supports a 720000ms foreground timeout, use it. Otherwise start this command in the
   background and wait for that same call to finish. Parse its terminal JSON: only
   \`status:"ok"\` with non-empty \`agent_text\` is a usable Codex result.
7. After the calls finish and their evidence has been recorded, remove only the prompt files created
   for this pass. Report any cleanup error and keep the evidence.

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

Present each usable outside output in full under its own header: Codex under
\`CODEX SAYS (${spec.label} — contextual review)\` and the blind Claude subagent under
\`CLAUDE SUBAGENT (${spec.label} — blind review)\`; with one usable voice, present that one. When
both outside voices are usable, then build the consensus table only after both have returned,
with one row per fixed ${comparisonUnit}: ${spec.consensusDimensions} For each ${comparisonUnit} record each voice's
judgment from its own output: \`CONFIRMED\` when the two judgments agree, \`DISAGREE\` when they
${phase === "plan-case-review" ? "explicitly differ" : "differ (a taste decision)"}. A critical finding raised by only one voice is still flagged. The table
must label the blind and contextual inputs and state that they had intentionally different context.
Record \`consensus_confirmed\` as the number of CONFIRMED ${comparisonUnit}s and \`consensus_disagree\` as
the number of DISAGREE ${comparisonUnit}s.${phase === "plan-case-review" ? `

If either voice omitted a group's explicit judgment or could not judge it, mark that group N/A and
exclude it from both counts. Do not dispatch another review to fill missing judgments. A problem
found by only one voice still goes to the subsequent primary review for verification against the
complete artifacts and repository evidence. Agreement that a problem exists is still CONFIRMED,
not a clean result.` : `

If either voice gives no clear judgment on a dimension, keep the row and say whose judgment is missing.
Exclude that dimension from both counts.`} With fewer than two usable outside voices, consensus is N/A and both counts are zero.`;
}
