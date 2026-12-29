/**
 * @fileoverview 构建设计图片生成与反馈批准流程
 */
import type {BuildContext} from ".";
import {HARD_REJECTIONS, LITMUS_CHECKS} from "./gen-design-review-lite.ts";
import {FILESYSTEM_BOUNDARY, REVIEW_WAIT, reviewParticipants} from "./gen-planning-voice-protocol.ts";

/**
 * 生成 design-consultation 和 design-shotgun 在视觉阶段使用的公共流程
 * @param ctx 包含当前 Skill 和宿主的构建上下文
 * @param rawMode 设计入口名称
 */
export function genDesignRuntime(ctx: BuildContext, rawMode?: string): string {
    if (rawMode !== "consultation" && rawMode !== "shotgun") {
        throw new Error(`DESIGN_RUNTIME requires consultation or shotgun — got ${rawMode ?? "(none)"}`);
    }
    const entry = {...ctx, skillName: `design-${rawMode}`};
    return `${genDesignSetup(entry)}\n\n${genDesignShotgunLoop(entry)}`;
}

/**
 * 生成设计入口的图片能力检查指令
 * @param ctx 当前宿主的构建上下文
 */
export function genDesignCapability(ctx: BuildContext): string {
    return ctx.hostName === "codex" ? "Check the current host's built-in `$imagegen` skill and retain its availability."
        : "Run `command -v codex` and retain its result for image generation.";
}

/**
 * 生成三个设计入口在视觉阶段使用的后端与检查规则
 * @param ctx 包含当前 Skill 和宿主的构建上下文
 */
export function genDesignSetup(ctx: BuildContext): string {
    const codex = ctx.hostName === "codex";
    const backend = codex
        ? `Use the current Codex host's \`$imagegen\` with each complete confirmed brief. If the entry did not check
this built-in skill, check availability before generating. Save or copy its selected result to that item's exact target path.`
        : `If no capability result was retained at entry, check the Codex image backend with \`command -v codex\`. Pass each complete brief as one single-quoted shell argument. Write any apostrophe in the brief as \`'\\''\`:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design.ts" imagegen \\
  --brief '<complete confirmed brief>' \\
  --output "<exact target image path>" || exit $?
\`\`\`

This command uses Codex \`$imagegen\`. Keep its exit status and stdout JSON for this attempt. On success, use the validated image path.`;
    const shotgun = ctx.skillName === "design-shotgun";
    const consultation = ctx.skillName === "design-consultation";
    let failure: string;
    if (shotgun) {
        failure = `Only after explicit user agreement, remove an item whose retries are exhausted from the current
list. Keep a nonempty list and preserve every retained original label and exact target path. Leave
existing PNGs on disk. For example, removing failed B from A/B/C leaves A/C, and selecting C still
means variant-C.png.`;
    } else {
        failure = `Generate A, B and C before publishing the Board. If ${consultation ? "generation or inspection" : "generation"} still fails
after the allowed retries, report the unfinished item and offer to regenerate it. Do not publish a smaller comparison.`;
    }
    const inspectionFailure = shotgun || consultation
        ? "regenerate that image"
        : "flag that image with its issue; in standalone PDR, offer to regenerate it and keep it for the Board if the user declines; inside Autoplan, follow the parent's decision rules";
    const inspectionRetry = shotgun || consultation
        ? "Apply the same retry and failed-item rules to generation and inspection failures."
        : "Apply the retry and failed-item rules to generation failures.";
    let unavailable: string;
    let generation: string;
    if (shotgun) {
        unavailable = "Retain the confirmed briefs and stop at the unfinished visual step. Without images, there is no completed design selection.";
        generation = `Generate the variants in parallel: dispatch one subagent per variant, each using this host's
image entry above with its own complete brief and exact target path. Each subagent generates its
image, inspects it as described below, and retries within these limits: when rate-limited, wait a few
seconds and retry, at most 3 times; ${codex
        ? "when image generation succeeds but the output is missing or empty"
        : "when imagegen exits with code 1, its stdout JSON reports `exit_code:0`, and the exact target image is missing or empty"},
retry once; when inspection fails, regenerate once. Wait for every subagent's actual result. If every
variant failed, switch to generating them one by one in order and tell the user.`;
    } else if (consultation) {
        unavailable = "Return to the caller: when the user has not skipped previews, the caller writes the HTML preview; when the user skipped previews, go to text confirmation. Neither produces a new image approval.";
        generation = `Dispatch generation for all of the images together, each with its own complete brief and exact
target path. When a call is rate-limited, wait a few seconds and retry it, at most 3 times. Then
inspect every image; when inspection fails, regenerate once and inspect again.`;
    } else {
        unavailable = "Continue the complete text review without a new image approval.";
        generation = `Generate the images one by one in order, finishing each output before the next. When a call is
rate-limited, wait a few seconds and retry, at most 3 times. Inspect each image after it is generated.`;
    }
    return `### Design Setup

An explicit text-only choice skips this visual loop.${shotgun ? ` On Revisit, go directly to the Comparison Board
with the confirmed and checked existing images. The image backend is needed only if regeneration is requested.` : ""}

At the entry, only check the image capability and keep that result. Generate only after the entry's
complete design brief, exact design directory, and original-label/path list are confirmed, reusing this
round's successful capability check. Keep those inputs and every actual command result through this
loop. The entry determines its count and direction differences. Keep the formal images and Board in this run's design directory under
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/\`. Only images use \`variant-<LABEL>.png\`. The Board is \`design-board.html\`.
The project database stores feedback and approval by design directory and Taste once per project.

${backend}

Keep the current Codex authentication boundary. If the backend is unavailable, report the actual reason. ${unavailable}

Writing an image updates that path immediately, and a later failure does not undo earlier successful images.
Report changed paths and the first unfinished step on failure.

### Generate and Inspect

${generation}

Preserve labels even when the input order changes. Use only exact successful output paths from this round${shotgun ? ", or the explicit Revisit list" : ""}; a preexisting file is not proof of this call's success.
${failure}

Read every actual image and compare it with its full brief: headings, labels and body copy are legible
with no misspellings; every required element is present; the layout and interface are coherent and
look like a real product interface rather than a collage. A concrete problem counts as a failed
inspection: ${inspectionFailure}. Retain one inspection result for every item:

\`\`\`json
{"pass":true,"issues":""}
\`\`\`

Use \`{"pass":false,"issues":"<concrete issue>"}\` for a failed inspection. ${inspectionRetry} If inspection is unavailable,
use \`pass:true\` and explain the skipped check in \`issues\`. The image can still go on the Board; its quality is unchecked.
An output path or successful generation never substitutes for this inspection.`;
}

/**
 * 生成三个设计入口使用的 Board 反馈与批准流程
 * @param ctx 包含当前 Skill 和宿主的构建上下文
 */
export function genDesignShotgunLoop(ctx: BuildContext): string {
    const question = reviewParticipants(ctx.hostName).ask;
    const taste = ctx.skillName === "design-shotgun";
    // PDR 的列表里会有用户不愿重画、没通过检查的图
    const keepsDeclinedImage = ctx.skillName !== "design-shotgun" && ctx.skillName !== "design-consultation";
    const rejection = taste ? `
When the user explicitly rejects an exact displayed image, confirm the rejection and any reason before
updating Taste. The same confirmation can cover rejection and its reason; reuse that answer rather
than asking again. This may happen before any final choice, including before regeneration:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design.ts" taste rejected "<exact rejected image path>" --reason '<confirmed reason>' || exit $?
\`\`\`

For either Taste command, pass the confirmed reason as one single-quoted shell argument. Write an
apostrophe as \`'\\''\`. Omit \`--reason\` when no reason was confirmed. Only actual \`fonts: ...; colors: ...; layouts: ...;
aesthetics: ...\` clauses supply dimensions; ordinary text or no reason records only the session.
Use the returned Taste result. Non-selection, low ratings, failed images, and regeneration do not by
themselves mean rejection. If the Taste write fails, report the error,
keep the rejection and continue with regeneration or final confirmation.
` : "";
    const approved = taste ? `
After verifying this round's approval write result, handle Taste before returning to the entry.
Only with a confirmed reason, check the current preferences for conflicts:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design.ts" taste show --reason '<confirmed reason>' || exit $?
\`\`\`

Use the returned \`conflicts\` from the complete preference history. Without a confirmed reason, skip the conflict check and run \`taste approved\` directly without \`--reason\`.
If there are conflicts, explain them and ask
the user whether to update the long-term preference or use this choice only this time. Only this
time: keep the saved approval and write no Taste. Update, or no conflict: record the approval with the
exact selected PNG:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design.ts" taste approved "<exact approved image path>" --reason '<confirmed reason>' || exit $?
\`\`\`

The same optional-reason and actual-dimension rules apply. Reading an existing approval as input does
not record another approval session. If the conflict check or Taste write fails, report
its error, skip the remaining Taste operation and return the approved image. Do not update preferences
without checking the confirmed reason for conflicts.
` : "";
    const compare = `_DESIGN_BOARD=$(bun -e 'import {join} from "node:path"; console.log(join(process.argv[1], "design-board.html"))' "$_DESIGN_DIR") || exit $?
bun "\${PARAX_ROOT}/bin/parax-design.ts" compare \\
  --images "$_DESIGN_IMAGES" --output "$_DESIGN_BOARD"`;
    return `### Comparison Board

Set \`_DESIGN_IMAGES\` to the comma-separated exact paths of the current retained list, in display
order. This list alone supplies the Board's images. Labels come from their filenames; ratings and
selection retain those identities. ${keepsDeclinedImage
        ? "Publish all three generated images once each has an inspection result. A recorded skip is enough when inspection was unavailable. After a failed inspection, include the image if the standalone PDR user chooses to keep it or if the Autoplan parent decides to retain it:"
        : "Publish the retained images after following the steps above:"}

\`\`\`bash
${compare} --serve || exit $?
\`\`\`

The CLI writes self-contained HTML, starts or attaches to the project's background daemon, publishes
this Board, opens its URL, and returns. Stdout has two separate JSON objects: the render result
\`{"outputPath":"...","variants":<actual count>}\`, then the publication result
\`{"id":"...","url":"...","sourceDir":"..."}\`. Retain the exact \`id\` as \`BOARD_ID\`,
\`url\` as \`BOARD_URL\`, and verify \`sourceDir\` equals this directory. HTML alone is not publication.

Successful publication replaces older Boards for this directory only after full validation. Active Boards in other directories remain available.
At capacity the least recently used completed Board can be evicted. ${keepsDeclinedImage ? "In standalone PDR, capacity" : "Capacity"}, active-version conflicts, invalid discovery, and HTML or
publication errors stop at their actual failure. An old URL is not evidence of new publication.
${keepsDeclinedImage
        ? `If the Board server cannot start, standalone PDR shows the images and collects the choice and feedback
in chat with ${question}. If only the Board step fails inside Autoplan, report the error and continue
with the automatic choice below using this run's valid images and original labels, without a Board URL.`
        : `If the Board server cannot start, read the actual images and collect a chat choice and feedback with
${question}, then follow the same confirmation and approval below.`}
${keepsDeclinedImage ? `
When PDR runs inside Autoplan, first read the actual retained images, then apply the parent's Taste
rules to image selection, feedback decisions, and the summary. Do not wait for manual Board input or
ask for another summary confirmation. Keep the selected image, reasoning, and impact for the final gate.
Follow the parent's direction-change rules: retain the original direction until the user accepts a
change at the final gate. Skip the manual feedback and confirmation below and use the shared approval
input and writer: record the automatic choice and its actual reason in \`feedback\`; do not
invent user ratings or comments. Keep the image inspection, labels, paths, fields, and tool permissions.
` : ""}
### Wait and Read Feedback
${keepsDeclinedImage ? "The following wait and feedback loop is for standalone PDR." : ""}

With no published Board, skip the URL wait and feedback read. Use the chat reply for the rejection,
regeneration or final confirmation below. With a published Board, the Board is the chooser: Large/Grid views, original-label
selection, 0–5 ratings, comments, More like this, overall feedback, Totally different, Match my design, custom regeneration, and final Submit.
${ctx.hostName === "agy" || ctx.hostName === "codex" ? "In chat, show" : "Use AskUserQuestion to show"} the exact \`BOARD_URL\` and wait for the user to rate, comment, regenerate,
or submit there and tell this conversation when finished. Include the URL on every wait; while the
Board works, do not ask for another chat preference. After the user responds, read:

\`\`\`bash
DESIGN_FEEDBACK=$(bun "\${PARAX_ROOT}/bin/parax-design.ts" feedback read "$_DESIGN_DIR" "$BOARD_ID") || exit $?
printf '%s\\n' "$DESIGN_FEEDBACK"
\`\`\`

The reader returns current submitted feedback, otherwise current pending feedback, otherwise JSON
\`null\`. It filters by boardId in the project database. Skip another Board’s record without checking its feedback fields. Invalid current feedback stops the loop. Consume only this reader result. Ratings may cover only some retained images. Leave missing ratings as not supplied.
Stop if a supplied rating, choice, comment key, or \`more_like_<variant>\` reference names a label outside the retained set.

- \`regenerated:false\`: consume \`preferred\`, all ratings (0 means unscored), actual comments,
  and \`overall\`; proceed to final confirmation.
- \`regenerated:true\`: retain the complete request, including \`regenerateAction\`; preferred may
  be null. Actions include \`different\`, \`match\`, \`more_like_<variant>\`, \`custom\`, and user text.
  When the request names a source variant for each design element, carry those choices into the new
  brief using the original labels.
- JSON \`null\`: use an explicit choice or regeneration request from the direct reply. Otherwise keep
  waiting. A direct reply needs no stored feedback.
${rejection}
For a pending regeneration, consume and clear only the current request after retaining its full
feedback, original briefs and original labels${taste ? ", and any explicitly agreed removal" : ""}:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design.ts" feedback clear-pending "$_DESIGN_DIR" "$BOARD_ID" || exit $?
\`\`\`

A direct regeneration reply has no pending request to clear. Merge confirmed feedback into each complete brief,
retain the same source analysis, regenerate at the same retained target paths with this entry's
generation rule above, and inspect again. Update \`_DESIGN_IMAGES\` only from the resulting retained list.
Without a Board, show the regenerated images in chat and collect the next decision there.
Only with a published Board, render without a new publication and reload the same Board:

\`\`\`bash
${compare} || exit $?
bun "\${PARAX_ROOT}/bin/parax-design.ts" board reload \\
  "$_DESIGN_DIR" "$BOARD_ID" || exit $?
\`\`\`

On \`{"reloaded":true}\`, wait for feedback at the same URL. If the reload is refused or unconfirmed, stop; do not replay it.
If the page did not acknowledge feedback, the user can copy it into the chat. Keep an acknowledged
final choice. Expiry or reader failure stops this Board loop.

### Confirm and Save Approval
${keepsDeclinedImage ? "\nStandalone PDR follows this manual confirmation; Autoplan goes directly to the shared approval input below.\n" : ""}
When the caller supplies an existing approval as input, read it with \`bun "\${PARAX_ROOT}/bin/parax-design.ts" approval read "$_DESIGN_DIR"\`
and use the returned label to locate the selected PNG. Reading that choice does
not create a new approval or update Taste.

For submitted feedback, a direct final choice after reader null, or server-start-failure chat feedback,
show the actual summary with \`Preferred\`, \`Ratings\`, \`Comments\`, and \`Direction\`. Preserve missing
ratings or comments as not supplied. Use ${question} to confirm before saving. Confirm the exact
retained label and its PNG; no wait or summary is itself a design finding or counted design decision.

Reserve a managed semantic input:

\`\`\`bash
PLAN_TMP_DIR="\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR" || exit $?
DESIGN_APPROVAL_INPUT=$(bun -e '
import {writeFileSync} from "node:fs";
import {join} from "node:path";
const path = join(process.argv[1], "design-approval." + crypto.randomUUID() + ".json");
writeFileSync(path, "", {flag: "wx", mode: 0o600});
console.log(path);' "$PLAN_TMP_DIR") || exit $?
printf 'DESIGN_APPROVAL_INPUT=%s\\n' "$DESIGN_APPROVAL_INPUT"
\`\`\`

Use the host's file editor at that exact path with only these three fields:

\`\`\`json
{"approved_variant":"<retained A–H label>","feedback":"<confirmed feedback>","screen":"<screen>"}
\`\`\`

Save the approval and use the object returned by the writer:

\`\`\`bash
DESIGN_APPROVAL=$(bun "\${PARAX_ROOT}/bin/parax-design.ts" approval write "$_DESIGN_DIR" "$DESIGN_APPROVAL_INPUT") || exit $?
printf '%s\\n' "$DESIGN_APPROVAL"
\`\`\`

The writer returns the saved five-field object (\`approved_variant\`, \`feedback\`, \`date\`, \`screen\`, and \`branch\`).
Check that it matches the confirmed label, feedback, and screen, and locate \`variant-<approved_variant>.png\`
in \`$_DESIGN_DIR\`. Only then remove \`DESIGN_APPROVAL_INPUT\`.
${approved}
Return the strict approval, exact selected PNG, confirmed direction and still-valid constraints to
the entry. If required approval fails, report the error and keep the images; do not hand off an
unverified approval.`;
}

// PDR 和 Design Review 共用的七项检查计分表
const LITMUS_SCORECARD = `\`\`\`text
INDEPENDENT DESIGN CHECKS — LITMUS SCORECARD

Check                                         Local   External  Consensus
App/service/screen purpose clear above the fold —       —      —
One strong visual anchor                      —       —      —
Scannable by headlines only                    —       —      —
Each section has one job                      —       —      —
Cards actually necessary                       —       —      —
Motion improves hierarchy or atmosphere        —       —      —
Feels premium without decorative shadows       —       —      —
Hard rejections triggered                      —       —      —
\`\`\``;

/**
 * 生成设计评审的源码核对及其他设计入口的独立意见
 * @param ctx 包含当前 Skill 和宿主的构建上下文
 */
export function genDesignOutsideVoices(ctx: BuildContext): string {
    const review = ctx.skillName === "design-review";
    const consultation = ctx.skillName === "design-consultation";
    if (!review && !consultation && ctx.skillName !== "plan-design-review") {
        return "";
    }
    const host = ctx.hostName ?? "claude";
    let local: string;
    let question: string;
    let native: string;
    if (host === "agy") {
        local = "AGY";
        question = "ask_question";
        native = "`invoke_subagent` in a fresh context; match the returned ID to its terminal `send_message` or event";
    } else if (host === "codex") {
        local = "Codex";
        question = "request_user_input";
        native = '`spawn_agent` with `fork_turns: "none"`; collect the matching `FINAL_ANSWER` or use `wait_agent` for the same task';
    } else {
        local = "Claude";
        question = "AskUserQuestion";
        native = "the Agent tool";
    }
    const cli = `bun "\${PARAX_ROOT}/bin/parax-agent.ts" --host ${host}`;
    // 各入口的时机和两路输入，PDR 按独立调用或 Autoplan 编排选择流程
    let opening: string;
    if (review) {
        opening = `### Independent Frontend Source Check

Immediately after the Phase 6 browser baseline and before triage, run a read-only check of
relevant frontend source. This check cannot replace Browser evidence or the final report.
Supply the actual pages, baseline observations, applicable design constraints and exact source
paths to both calls; no Plan is required. The external agent checks spacing systems, typography, color tokens,
responsive rules, accessibility, motion and whether cards serve a real interaction. The ${local}
subagent independently checks cross-file spacing, color, breakpoints and accessibility consistency,
without reading the external agent's conclusions. Both return concrete issue, impact, severity, correction and
file:line. Do not send either call to audit the Plan or repeat the running-page browser audit.

Give the external agent the following checks: classify the page as marketing/landing, app UI, or hybrid,
apply the matching design rules, and judge the first check on the first screen. Answer all seven litmus checks:
${LITMUS_CHECKS.map((item, index) => `${index + 1}. ${item}`).join("\n")}
Check seven hard rejections separately: ${HARD_REJECTIONS.join("; ")}. Answer from actual source and baseline evidence;
mark what cannot be established rather than guessing from source alone.

Use the standalone review preflight below first.`;
    } else {
        opening = `### ${consultation ? "Optional Independent Design Suggestions" : "Independent Design Checks"}

${consultation
        ? `After context and optional research, before the complete proposal, offer independent design
suggestions with one ${question} in the shared question format. Supply both calls with complete task context, the confirmed
memorable characteristic, system constraints, Taste, and actual research evidence. In Plan-output
mode also supply the selected formal Plan reference (\`parax-plan://<slug>/<plan_key>\`) and applicable constraints. Each call proposes a concrete visual
direction, specific fonts, hex colors, CSS variables, layout, and at least two deliberate departures
from domain conventions with reasons tied to the task. Ask the external agent to describe the first-screen composition
and specify colors for the background, surfaces, primary text, muted text, and accents. Ask the ${local}
subagent what its design should make the user feel in the first three seconds. It receives the complete
context independently, without the main proposal or the external agent's output.`
        : `After every visual target is settled, or the established text path ends the visual step, run
independent design checks before the seven passes using the applicable branch below. Both calls read the
complete current Plan at the exact \`PLAN_TEMP\` path. The external reviewer receives the full Hard Rejections, Seven
Litmus Checks, and Page Type Rules and returns explicit litmus answers, concrete issues, user impact,
and corrections. The ${local} subagent reads only that full Plan independently, without main-session or external
conclusions, and checks hierarchy, loading/empty/error/success/partial states, the user journey,
specific design choices, and ambiguity affecting implementation. Ask for issue, impact, severity,
and correction.`}

${consultation ? "If declined, continue to the proposal" : `For standalone PDR, offer the check with one ${question} in the shared question format. If declined, continue to Phase 4`} without a call or a check log. If
accepted, use the standalone review preflight below.${consultation ? "" : " PDR inside Autoplan instead uses the automatic branch below."}`;
    }
    // 各入口的综合方式，PDR 和 Design Review 用同一张计分表
    let synthesis: string;
    if (consultation) {
        synthesis = `Use actual agreements in the complete proposal. Present differing font, color, layout, and
other suggestions as concrete alternatives with the current recommendation and reasons. One usable
output remains single-model evidence. With none, continue the proposal from existing evidence.`;
    } else {
        synthesis = `Present usable findings under \`[<agent>]\` and \`[subagent]\`, and tag findings both voices raised
\`[cross-model]\`. Fill this scorecard from the actual outputs, using \`CONFIRMED\` for agreement,
\`DISAGREE\` for different judgments, and \`NOT SPEC'D\` when the outputs lack enough information. A
missing voice or an unanswered check is not consensus or a pass:

${LITMUS_SCORECARD}

${review
        ? `Show genuine disagreements without treating either as proven. Check cited source and relevant
browser evidence before merging a source issue into triage; an unverified source opinion is not a
screenshot finding. This Phase 6 handoff runs before triage, not after publication.`
        : `Verify each finding against the Plan before using it. Carry agreed issues into the appropriate
pass, show both actual judgments for disagreements, and put Hard Rejections first in Pass 1. These
checks neither replace the seven passes nor authorize a Plan edit. Present the completed scorecard
and findings to the user before invoking the audit writer. A promise to summarize later is not this
synthesis.`}`;
    }
    // 只有 PDR 每次都带着准确 Plan 写记录
    const planOnly = !review && !consultation;
    let mainTask: string;
    let auditTiming: string;
    let nextStep: string;
    if (review) {
        mainTask = "audit";
        auditTiming = "After the source check,";
        nextStep = "triage";
    } else if (consultation) {
        mainTask = "proposal";
        auditTiming = "After an accepted attempt";
        nextStep = "the complete proposal";
    } else {
        mainTask = "review";
        auditTiming = "After the accepted standalone attempt or the automatic Autoplan attempt";
        nextStep = "Phase 4";
    }
    // 绑定和不绑定 Plan 的命令都直接传入本次审计结果
    const auditInput = '{"designOutsideVoices":{"status":"<clean|issues_found>","source":"<source>"}}';
    const foreground = host === "claude" ? " with `run_in_background:false`" : "";
    const planIntro = review
        ? "Use it for standalone review. Only if an exact formal Plan was read,"
        : "The command above is for root output. In Plan-output mode,";
    return `${opening}

Use a fresh ${local} subagent for the local check. Keep the preflight JSON's \`agent\` as \`REVIEW_AGENT\` for every external call.
Use that value for \`<agent>\` (codex, claude, or agy). Only \`REVIEW_AGENT = codex\` uses \`web_search="cached"\`.
Never try a third agent. Keep image generation and visual comparison on Codex.
${planOnly ? `
### PDR Inside Autoplan

Reuse the parent's retained \`external_reviews\` switch and probe result, including \`REVIEW_AGENT\`. Do not repeat the optional-review
question, binary check, or parallel dispatch. Both calls use this repository's read-only boundary and
the same complete current Plan and design questions above.

1. Dispatch a fresh ${local} blind review using ${native}${foreground}.
   Give it the complete current Plan and the ${local} design questions above, without main-session
   analysis, preceding summaries, or another answer. Wait for its actual return or failure;
   only a complete, non-empty answer is usable.
2. Only after the blind attempt returns or fails, and only when parent preflight made the external reviewer available,
   prepare \`DESIGN_CHECK_PROMPT\` with that same complete Plan and the external design questions above.
   Add the actual preceding requirement findings and disagreements only to the external reviewer. Do not include the
   blind answer. Set that variable and \`REVIEW_AGENT\` in the same shell call:

\`\`\`bash
: "\${REVIEW_AGENT:?set REVIEW_AGENT from preflight}"
printf '%s\\n\\n%s' "${FILESYSTEM_BOUNDARY}" "$DESIGN_CHECK_PROMPT" | CODEX_TIMEOUT_MS=600000 ${cli} run review --agent "$REVIEW_AGENT"
\`\`\`

The adapter allows ten minutes. If the host supports a 720000ms foreground timeout, use it.
Otherwise start the command in the background and wait for the same call to finish. Read its terminal JSON; only
\`status:"ok"\` with non-empty \`agent_text\` is usable. When external review is disabled or unavailable, still run
the blind review and skip the contextual call. A failed, timed-out, empty, or partial answer is not a
usable voice. Keep the actual failure and any usable other result; with neither, explain the limit
without treating it as a design finding. Keep the existing model, provider, and authentication boundary.
Continue at Synthesis and Audit below, using the actual outputs; do not run the standalone dispatch.

### Standalone PDR Dispatch
` : ""}
For this standalone check only, read the setting before probing or dispatching either voice:

\`\`\`bash
REVIEW_SETTING=$(bun "\${PARAX_ROOT}/bin/parax-config.ts" get external_reviews) || exit $?
if [ "$REVIEW_SETTING" = enabled ]; then
  ${cli} preflight
else
  echo REVIEWS_DISABLED
fi
\`\`\`

On REVIEWS_DISABLED or a setting read error, skip both calls, report the reason (including the original
error if present), and follow the unavailable path through synthesis and audit. When enabled, prepare both complete
inputs before dispatch. Both use the current repository root and read-only access. If preflight fails,
report the reason and run only the local check. Only on \`exitCode === 0\`, dispatch both calls in parallel:
submit the local call first and the external command in the same turn.
For the local check use ${native}${host === "claude" ? " with `run_in_background:true`" : ""}.
Set \`REVIEW_AGENT\` from preflight. Assign the fully serialized external input to \`DESIGN_CHECK_PROMPT\`, and allow 300000ms for the adapter.
${REVIEW_WAIT}${host === "claude" ? " For a foreground external command, set `run_in_background:false`." : ""}

\`\`\`bash
: "\${REVIEW_AGENT:?set REVIEW_AGENT from preflight}"
rc=0
DESIGN_RESULT=$(printf '%s\\n\\n%s' "${FILESYSTEM_BOUNDARY}" "$DESIGN_CHECK_PROMPT" | CODEX_TIMEOUT_MS=300000 ${cli} run review --agent "$REVIEW_AGENT") || rc=$?
printf '%s' "$DESIGN_RESULT" | jq -r '.stderr_tail // empty' >&2
if [ "$rc" -ne 0 ]; then
  printf '%s' "$DESIGN_RESULT" | jq -r '.reason // .status' >&2
  exit "$rc"
fi
DESIGN_ANSWER=$(printf '%s' "$DESIGN_RESULT" | jq -er '.agent_text') || exit $?
printf '%s SAYS:\\n' "$(printf '%s' "$DESIGN_RESULT" | jq -r '.agent | ascii_upcase')"
printf '%s\\n' "$DESIGN_ANSWER" | sed 's/^/> /'
\`\`\`

Wait for the local subagent's final answer; its launch receipt is not a check result.
Use only the final quoted answer under \`<AGENT> SAYS:\` from a successful call. Other output is diagnostic;
without a quoted answer, no external opinion is available. Report
authentication failures, timeouts, and empty responses separately. Keep the existing model, provider,
and authentication boundary. Wait for all dispatched calls to reach success, failure, timeout, or
empty response before synthesizing. Missing results are not findings. An external call that fails
authentication, times out, or returns empty output is unavailable: keep a usable ${local} result and mark
it as a single voice. Failures of these calls do not block the main ${mainTask}.

### Synthesis and Audit

${synthesis}

Use \`<agent>+subagent\` for two usable outputs, \`<agent>-only\` or \`subagent-only\` for one, and
\`unavailable\` for none. ${auditTiming} write exactly one
audit row. Set \`issues_found\` when any usable output raised a design issue, otherwise \`clean\`:

\`\`\`bash
printf '%s' '${auditInput}' |
  bun "\${PARAX_ROOT}/bin/parax-review-log.ts" write-design-outside-voices${planOnly ? ' "$PLAN_FILE"' : ""} || exit $?
\`\`\`
${planOnly ? "" : `
${planIntro} use this command instead:

\`\`\`bash
printf '%s' '${auditInput}' |
  bun "\${PARAX_ROOT}/bin/parax-review-log.ts" write-design-outside-voices "$PLAN_FILE" || exit $?
\`\`\`
`}
Use the writer's returned \`ledgerPath\` and \`records\`. This ordinary audit row stays in the branch Review Log
and stays outside the Dashboard, Report, and completion gate. Do not replay a successful or unconfirmed
append. If the audit write fails or its result is unconfirmed, report the error and continue to ${nextStep}
with the available findings.`;
}

/**
 * 生成四个设计入口共用的用户行为规则
 *
 * 由 plan-design-review design-shotgun design-html 和 design-review Skills 消费
 */
export function genUXPrinciples(): string {
    return `### User Behavior Rules

- Make the interface self-evident. Needing an explanation is evidence of a design gap.
- Users scan rather than read: headings, grouping, and emphasis must carry the meaning.
- Users pick the first plausible option: make the correct action easiest to find.
- Users reuse the first method that worked instead of learning the whole system: make every step clear.
- Guidance must be brief, timely, and at the point of action. Long instructions will not be read.
- Thinking matters more than click count: several obvious steps beat one ambiguous choice.
- Remove half the words when that improves clarity, then repeat. Remove welcome copy and promotional
  filler rather than using instructions to compensate for a confusing interaction.
- Use familiar logo, navigation, search, and clickable affordances. Every region should explain its
  purpose within two seconds. Controls must be discoverable without hover.
- Reduce competing emphasis, reorganize related content, and delete clutter. Clarity beats consistency
  when the two conflict.
- Keep navigation visible, mark the current section, and use breadcrumbs for deep pages. Users should
  be able to identify the application, current page, and major sections from the navigation alone.
  Show the options at this level, the user's location, and where to search.
- Hidden prices or limits, punitive formatting requirements, irrelevant questions, forced tours, and
  careless presentation damage trust. Make the task obvious, disclose limits, save steps, explain
  errors, and provide recovery to restore it.
- On mobile, keep actions discoverable and touch targets at least 44px. Put urgent actions within
  easy reach and give less frequent tasks a clear path.`;
}
