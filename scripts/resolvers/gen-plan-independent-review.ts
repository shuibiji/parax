/**
 * @fileoverview 构建 Plan 前提确认后的单次独立复核规则
 */

import type {BuildContext} from ".";
import {FILESYSTEM_BOUNDARY, reviewParticipants} from "./gen-planning-voice-protocol.ts";

/**
 * 生成 Plan 阶段的单次独立复核规则
 *
 * 由 plan Skill 在前提确认后和方案比较前消费
 * @param ctx 构建上下文
 * @returns 当前宿主的独立复核规则
 */
export function genPlanIndependentReview(ctx: BuildContext): string {
    const {host, local, dispatch, ask} = reviewParticipants(ctx.hostName);
    return `## Independent Review (optional)

Read the review setting before probing the external reviewer:

\`\`\`bash
REVIEW_SETTING=$(bun "\${PARAX_ROOT}/bin/parax-config.ts" get codex_reviews) || exit $?
if [ "$REVIEW_SETTING" = enabled ]; then
  bun "\${PARAX_ROOT}/bin/parax-agent.ts" --host ${host} preflight
else
  echo CODEX_DISABLED
fi
\`\`\`

Keep the preflight JSON's \`agent\` as \`REVIEW_AGENT\` and use it for \`<agent>\` (codex, claude, or agy).
Only \`exitCode === 0\` enables the external reviewer. For CODEX_DISABLED, a setting read error,
or an unavailable probe, explain the reason (report the original diagnostic on error) and offer a fresh
${local} reviewer or a skip. In every case, use ${ask} to ask whether the user wants one independent
review before comparing approaches. In the same question, explain that the reviewer gets a structured
summary of the requirement, key answers, premises, and available evidence, can inspect the repository
read-only, and does not see this conversation. Mention that the review usually takes 2–5 minutes and that the user
can skip it and go straight to comparing approaches. If they decline, set \`independentReviewEvidence\` to \`null\` and continue to Phase 4.

If they accept, assemble one structured summary as the review prompt: the requirement, the key answers with
relevant verbatim user quotes, the repository evidence, the confirmed premises, and the codebase context.
Include any related Plan the user selected and any external findings they authorized. Include the repository
root and every cited file path. The reviewer may read the repository, read-only. Start the prompt with this boundary:

> ${FILESYSTEM_BOUNDARY.replace(/\n/g, "\n> ")}

Then ask for four answers, direct and terse: the strongest interpretation of the requirement, the most
important missed evidence, the confirmed premise it challenges and what evidence would validate that
challenge (or \`none\` if it challenges no premise), and what to build first, what to defer, and how that
changes the approach comparison.

**When the external reviewer is available,** write the prompt with the native file writer to a new unique file under
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/\`. In one Bash call with a 6-minute outer timeout (\`timeout: 360000\`), set
\`REVIEW_AGENT\` from preflight and \`PROMPT_FILE\` to that exact path and run the adapter with a 5-minute budget. Only a successful result with \`status:"ok"\` and non-empty
\`agent_text\` supplies review text:

\`\`\`bash
: "\${PROMPT_FILE:?set PROMPT_FILE to the exact prompt path}"
: "\${REVIEW_AGENT:?set REVIEW_AGENT from preflight}"
CODEX_TIMEOUT_MS=300000 bun "\${PARAX_ROOT}/bin/parax-agent.ts" --host ${host} run review --agent "$REVIEW_AGENT" < "$PROMPT_FILE"
\`\`\`

If this attempt created a prompt file, remove it after the call finishes, times out, or fails to start.
For cleanup, set \`PROMPT_FILE\` to the same path in a separate Bash call:

\`\`\`bash
: "\${PROMPT_FILE:?set PROMPT_FILE to the exact prompt path}"
rm -f -- "$PROMPT_FILE"
\`\`\`

Report cleanup errors separately. Keep a usable external result even if cleanup fails.

Report the actual preparation or execution error before switching reviewers. Use the adapter's \`status\`:
\`auth_failed\` means authentication failed, \`timeout\` means the call timed out, and \`no_content\` means it returned no review text.
Use \`reason\` and \`stderr_tail\` for diagnostics. If there is no adapter JSON, report the original prompt or Bash error.

After acceptance, if external review was skipped or unavailable, its prompt file could not be written or read,
or its call fails, times out, or returns no usable text, dispatch one fresh ${local} subagent with the ${dispatch}. Give the subagent
the same complete prompt already in this session. If the subagent fails, times out,
or returns no usable text, say that the independent review is unavailable, set \`independentReviewEvidence\`
to \`null\`, and continue to Phase 4. Keep at most one usable result.

Show a usable result in full, verbatim, under \`SECOND OPINION (<agent>):\` or \`SECOND OPINION (${local} subagent):\`.
Then summarize it in three to five bullets: where you agree, where you disagree and why, and whether the
challenged premise changes your recommendation. When the review challenges a confirmed premise, use
${ask} to let the user revise that premise or keep it. Use the premise the user chose when
comparing approaches in Phase 4. Record the review and the user's decision in \`independentReviewEvidence\`;
never treat the reviewer's opinion as the user's decision.

---`;
}
