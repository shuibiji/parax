/**
 * @fileoverview 构建规划阶段的独立复核协议和宿主降级规则
 */

import {AGENT_NAMES} from "../../lib/agents/driver";
import type {BuildContext} from ".";

/**
 * 给出规划和代码评审所用的宿主名称和本家工具
 * @param host 当前宿主
 */
export function reviewParticipants(host = "claude") {
    if (host === "agy") {
        return {
            host,
            local: "AGY",
            dispatch: "invoke_subagent in a fresh context; collect the matching final answer by subagent ID",
            ask: "ask_question",
        };
    } else if (host === "codex") {
        return {
            host,
            local: "Codex",
            dispatch: 'spawn_agent with fork_turns: "none"; wait for its final answer with wait_agent',
            ask: "request_user_input or the preamble fallback",
        };
    } else {
        return {
            host,
            local: "Claude",
            dispatch: "Agent tool, foreground",
            ask: "AskUserQuestion",
        };
    }
}

// 规划独立复核支持的阶段
type PlanningVoicePhase = "plan-review" | "plan-eng-review" | "plan-case-review";

// 独立复核结果来源
const PLANNING_VOICE_SOURCE = {
    SUBAGENT: "subagent-only",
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
        baseInputs: `the complete latest strict Plan revision, the exact absolute path of its \`PLAN_TEMP\` working copy, and the repository root`,
        contextualInputs: `the actual premise, alternatives and scope investigation, prior planning summaries available
to this phase, and explicit tensions; do not invent conclusions from the eleven checks that have not run yet`,
        challenge: `Premises stated or assumed? Right problem? Alternatives dismissed too fast?
6-month regret? For each finding, state what is wrong, its severity, and a concrete fix`,
        consensusDimensions: `Premises valid? · Right problem to solve? · Scope calibration correct? ·
Alternatives sufficiently explored? · 6-month trajectory sound?`,
    },
    "plan-eng-review": {
        label: "engineering plan review",
        baseInputs: `the complete latest strict Plan revision, the exact absolute path of its \`PLAN_TEMP\` working copy, and the repository root`,
        contextualInputs: `the actual Scope Challenge findings, available summaries from earlier planning and Case reviews,
and explicit tensions; do not invent findings from the four engineering sections that have not run yet`,
        challenge: `Architecture sound? Coupling? Edge/error paths? Test gaps? Security surface?
Hidden complexity? For each finding, state what is wrong, its severity, and a concrete fix`,
        consensusDimensions: `Architecture sound? · Test coverage sufficient? · Performance risks addressed? ·
Security threats covered? · Error paths handled? · Deployment risk manageable?`,
    },
    "plan-case-review": {
        label: "plan case review",
        baseInputs: `the complete latest strict Plan revision, the absolute path of its \`PLAN_TEMP\` working copy, the repository root and the same saved independent CASE body in full; never obtain CASE from an embedded Plan node. Only if a CASE file is needed, include the same absolute path to one temporary copy in both prompts`,
        contextualInputs: `only preparation observations, actual decisions, and open questions already available after CASE preparation, save checks, and counter-evidence;
do not invent conclusions from the complete behavioral primary review that follows this pass`,
        challenge: `Does every Then make a testable claim? Does every scenario faithfully express
a requirement from the plan doc? Are there gaps a fresh reader would spot? Check the happy path and any applicable boundary,
failure, or invalid-input cases. Cite the plan evidence for every finding. For each
finding, state what is wrong, its severity, and a concrete fix. For each of these four check groups,
give an explicit judgment and its evidence; if evidence is insufficient, say that the group cannot be judged`,
        consensusDimensions: `Then testability · Fidelity to Plan requirements · Omissions visible to a fresh reader ·
Happy-path and applicable boundary/failure/invalid-input coverage.`,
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
its exact absolute path; the repository root; and the complete current Plan Direction when one exists, read by ID. Pass the content or a temporary copy, never the ID as a path`,
        exclude: "primary-review conclusions or another reviewer's output",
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
    },
};

// 受管主步交出待审提示，由父控另派只读复核
const MANAGED_REVIEW = `Managed single-stage: when external review is available and the prompt was saved, skip the direct call below.
   Save the prompt's absolute path as \`reviewPath\` with current events in \`receiptPath\`, keep the prompt
   and exit to release the slot. On resume read the parent's \`reviewLog\` for the actual answer instead
   of adapter JSON. Omit \`reviewPath\` and report only new events. Never repeat the call.`;

// 五分钟外审共用的宿主等待方式
export const REVIEW_WAIT = `If the host supports a 360000ms foreground timeout, use it.
Otherwise start the command in the background and wait for the same call to finish.`;

// 独立复核读取仓库时使用的文件系统边界
export const FILESYSTEM_BOUNDARY = `Review the maintainer's repository in read-only mode. Do not read or execute
installed assistant files under ~/.claude/, ~/.agents/ or ~/.gemini/, or at .claude/skills/ or agents/openai.yaml
at the repository root. Review the repository's own source, including its skills/ directory.`;

/**
 * 生成规划工作流的独立复核可用性探测规则
 *
 * 由 plan-review plan-eng-review plan-case-review 和 autoplan Skills 经各自生成器消费
 * @param ctx 构建上下文
 * @returns 当前宿主的独立复核预检规则
 */
export function genPlanningVoicePreflight(ctx: BuildContext): string {
    const {host, local} = reviewParticipants(ctx.hostName);
    const target = `Keep the preflight JSON's \`agent\` as \`REVIEW_AGENT\` (${AGENT_NAMES.join(", ")}, excluding ${host}).
Set it in each external call. Use its value for \`<agent>\` and uppercase it for \`<AGENT>\`.
Never try a third provider. If there is no preflight receipt, omit the agent field rather than guessing.`;
    if (ctx.skillName === "plan-eng-review" || ctx.skillName === "plan-review") {
        return `### Planning outside-voice preflight

${target}

Check \`bun "\${PARAX_ROOT}/bin/parax-config.ts" get external_reviews\` once for this review.
If \`disabled\`, skip this entire Outside Voice section. Do not probe, dispatch ${local}, or write an outside record.
Print "Outside voice skipped (external_reviews disabled). Re-enable: \`bun "\${PARAX_ROOT}/bin/parax-config.ts" set external_reviews enabled\`." and continue with the primary review's outputs.
If the configuration read fails, report the diagnostic and skip this entire Outside Voice section.
Continue with the primary review without probing, dispatching a reviewer, or writing an outside record.
If the command returns \`enabled\`, print: "Running the outside voice automatically (standard step). Disable: \`bun "\${PARAX_ROOT}/bin/parax-config.ts" set external_reviews disabled\`." Then run
\`bun "\${PARAX_ROOT}/bin/parax-agent.ts" --host ${host} preflight\` once and parse its JSON \`exitCode\`.
Only \`exitCode === 0\` makes the external reviewer available; any other result makes it unavailable. Never infer availability from
\`available\` alone. Keep the concrete result for the single external attempt below.`;
    }

    return `### Planning outside-voice preflight

${target}

Run this once for the planning workflow and reuse the result in later planning review phases.
Check \`bun "\${PARAX_ROOT}/bin/parax-config.ts" get external_reviews\` first.

- If \`disabled\`, do not probe or invoke the external reviewer. Keep the ${local} subagent only, tag
  \`[external-disabled]\`, and print "External review off (external_reviews disabled). Re-enable:
  \`bun "\${PARAX_ROOT}/bin/parax-config.ts" set external_reviews enabled\`."
- If the configuration read fails, report the diagnostic and keep the blind ${local} review. Skip the
  external probe and call; use \`[external-unavailable]\`.
- If the command returns \`enabled\`, run \`bun "\${PARAX_ROOT}/bin/parax-agent.ts" --host ${host} preflight\` once and parse its JSON
  \`exitCode\`. Only \`exitCode === 0\` makes the external reviewer available; every other result makes it unavailable and requires
  \`[external-unavailable]\`. Never infer availability from the \`available\` field alone.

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
    const {host, local, dispatch} = reviewParticipants(ctx.hostName);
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
2. Use ${host === "claude" ? "Write" : "the native file writer"}, not a shell heredoc, to save the complete prompt as \`${voice.promptFile}\` in that
   directory. Retain its absolute path as \`OUTSIDE_VOICE_PROMPT_FILE\`. If you cannot create the
   directory, read the required Plan, or save or open the shared prompt, report the error and take
   the no-result path in step 5. Both reviewers need that same input.
3. ${MANAGED_REVIEW}
   Standalone only: if the external reviewer is available, invoke it exactly once; in that same command, set
   \`REVIEW_AGENT\` from preflight and \`OUTSIDE_VOICE_PROMPT_FILE\` to the exact prompt path:
   \`CODEX_TIMEOUT_MS=300000 bun "\${PARAX_ROOT}/bin/parax-agent.ts" --host ${host} run review --agent "$REVIEW_AGENT" < "$OUTSIDE_VOICE_PROMPT_FILE"\`.
   Give this attempt at most 300000ms. ${host === "claude" ? `If supported, use the existing adapter's timeout and a 360000ms Bash timeout.
   Otherwise start the command in the background and wait for the same call to finish.` : REVIEW_WAIT}
   Read its terminal JSON. Only \`status:"ok"\` with non-empty \`agent_text\`
   is usable and gives \`source: <agent>-only\`. Do not dispatch ${local} after a usable external result.
4. Only if the external reviewer is unavailable or its attempt fails, times out, or returns empty output, dispatch one
   fresh ${local} subagent with the ${dispatch}.${host === "claude" ? " Set `run_in_background: false`." : ""} Give ${local} the absolute path
   of the same prompt file (\`OUTSIDE_VOICE_PROMPT_FILE\`) and instruct it to read the file in full before reviewing the Plan.
   Give this attempt a 300000ms timeout and wait for its actual terminal result. A complete non-empty
   direct answer gives \`source: subagent-only\`. Partial or failed results are not usable. Do not retry
   either reviewer or request a third attempt.
5. Show the complete usable answer and name the reviewer who supplied it. If ${local} supplied it and
   the fallback has not already been explained, give the reason from the original external probe or call.
   Retain the actual source and distinct findings. Include \`host: ${host}\` and \`agent: <agent>\` in the record. Omit \`agent\` if there is no preflight receipt or the receipt has no \`agent\`. Do not drop substantive findings. There is at most one usable Outside Voice;
   both consensus counts are zero. If neither attempt is usable, report the concrete failures and
   \`source: unavailable\`, continue with the primary review's outputs, and write no Outside Voice
   record. Do not invent evidence.
6. Keep the prompt until the attempted calls finish and their findings have been handled, then
   remove it if it was created. Report cleanup failure without erasing completed evidence.`;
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
    if ((phase === "plan-review" || phase === "plan-eng-review") && ctx.skillName === phase) {
        return genSingleVoicePass(ctx, phase);
    }

    const {host, local, dispatch} = reviewParticipants(ctx.hostName);
    const spec = PHASES[phase];
    // 两路复核都要回答本阶段汇总时比较的问题
    const challenge = phase === "plan-case-review" ? spec.challenge
        : `Give a judgment on each dimension: ${spec.consensusDimensions} ${spec.challenge}`;
    // 共识表每一行的统计单位
    const comparisonUnit = phase === "plan-case-review" ? "check group" : "dimension";
    return `### ${spec.label} — blind and contextual outside voices

${phase === "plan-case-review"
        ? `CASE preparation, save checks, and counter-evidence precede this pass; the complete behavioral primary review follows it. The blind reviewer receives no primary-session analysis. The contextual reviewer receives only observations, decisions, and open questions already available now, not invented primary-review conclusions.`
        : `The inline work is the primary review. The two outside voices use intentionally different context:\nthe ${local} subagent is blind to this session's analysis, while the external reviewer receives the investigation already\ndone in this phase and the applicable prior-phase material, not invented conclusions from checks that\nhave not run yet.`}
Both still receive one byte-identical complete common-base block.

1. Before writing either prompt, run
   \`mkdir -p "\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"\` in the shell. Use ${host === "claude" ? "the Write tool" : "the native file writer"}, NOT an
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
4. Invoke the blind reviewer as a ${local} subagent (${dispatch}) first.${host === "claude" ? " Set `run_in_background: false`." : ""} Its
   instruction must name only the absolute blind-prompt path and require it to read that file in full before
   reviewing the evidence. Wait for the attempt to return or fail before continuing. Only a complete,
   non-empty ${local} result is usable. If the blind reviewer reports a prompt read error, report that error and continue to step 5.
   Do not write or prepare the contextual prompt while the blind call is still running.
5. When preflight made the external reviewer available, write
   \`planning-voice-${phase}-contextual-<unique>.md\` in the same directory, with the same unique suffix. Retain its exact
   path for \`CONTEXTUAL_PROMPT_FILE\` below. Label it
   \`perspective: contextual\`, copy that marked common-base block byte-for-byte, then append a
   \`## Contextual Review Context\` section containing ${spec.contextualInputs}.
   Do not include the blind reviewer's output in the contextual prompt.
6. If saving or opening this prompt for input fails, report the error and keep any usable blind result.
   ${ctx.skillName === "plan-case-review" ? `${MANAGED_REVIEW}\n   Outside managed single-stage: ` : ""}When the external reviewer is available and the prompt was saved, feed stdin from the contextual prompt; in that same shell call,
   set \`REVIEW_AGENT\` from preflight and \`CONTEXTUAL_PROMPT_FILE\` to that exact path:
   \`CODEX_TIMEOUT_MS=600000 bun "\${PARAX_ROOT}/bin/parax-agent.ts" --host ${host} run review --agent "$REVIEW_AGENT" < "$CONTEXTUAL_PROMPT_FILE"\`.
   If the host supports a 720000ms foreground timeout, use it. Otherwise start this command in the
   background and wait for that same call to finish. Parse its terminal JSON: only
   \`status:"ok"\` with non-empty \`agent_text\` is a usable external result.
7. After the calls finish and their evidence has been recorded, remove only the prompt files created
   for this pass. Report any cleanup error and keep the evidence.

Retain \`host: ${host}\` and \`agent: <agent>\` with the source. Omit \`agent\` if there is no preflight receipt or the receipt has no \`agent\`. Use exactly these result states:

- Both usable: \`source: <agent>+subagent\`. Only now perform dual-voice synthesis.
- External review disabled, with a usable blind ${local} result: \`[external-disabled]\`,
  \`source: ${PLANNING_VOICE_SOURCE.SUBAGENT}\`.
- External reviewer unavailable or unusable, with a usable blind ${local} result: \`[external-unavailable]\`,
  \`source: ${PLANNING_VOICE_SOURCE.SUBAGENT}\`.
- No usable ${local} subagent result (failure, timeout, empty or partial output) with usable contextual review:
  \`[subagent-unavailable]\`, \`source: <agent>-only\`.
- Neither usable, including external review disabled or unavailable while ${local} has no usable result:
  \`[outside-voices-unavailable]\`, \`source: ${PLANNING_VOICE_SOURCE.UNAVAILABLE}\`; continue with the
  ${phase === "plan-case-review" ? "subsequent complete behavioral primary review, state that no outside opinion was obtained, and do not claim that the primary review is already complete" : "phase, keep the primary-review results obtained so far, and never invent outside evidence"}.

Present each usable outside output in full under its own header: the external reviewer under
\`<AGENT> SAYS (${spec.label} — contextual review)\` and the blind ${local} subagent under
\`${local.toUpperCase()} SUBAGENT (${spec.label} — blind review)\`; with one usable voice, present that one. When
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
