/**
 * @fileoverview 构建 Plan 前提确认后的单次独立复核规则
 */

import type {BuildContext} from ".";
import {FILESYSTEM_BOUNDARY} from "./gen-planning-voice-protocol.ts";

/**
 * 生成 Plan 阶段的单次独立复核规则
 *
 * 由 plan Skill 在前提确认后和方案比较前消费，Codex 宿主不生成这一步
 * @param ctx 构建上下文
 * @returns Claude 宿主的独立复核规则，Codex 宿主为空字符串
 */
export function genPlanIndependentReview(ctx: BuildContext): string {
    if ((ctx.hostName ?? "claude") === "codex") {
        return "";
    }
    return `## Independent Review (optional)

Read the review setting before probing Codex:

\`\`\`bash
if REVIEW_SETTING=$(bun "\${PARAX_ROOT}/bin/parax-config.ts" get codex_reviews); then
  if [ "$REVIEW_SETTING" = enabled ]; then
    bun "\${PARAX_ROOT}/bin/parax-codex.ts" probe
  else
    echo CODEX_DISABLED
  fi
fi
\`\`\`

Only a successful probe with JSON exitCode 0 enables Codex. For CODEX_DISABLED, a setting read error,
or an unavailable probe, explain the reason (report the original diagnostic on error) and offer a fresh
Claude reviewer or a skip. In every case, use AskUserQuestion to ask whether the user wants one independent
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

**When Codex is available,** write the prompt with the Write tool to a new unique file under
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/\`. In one Bash call with a 6-minute outer timeout (\`timeout: 360000\`), set
\`PROMPT_FILE\` to that exact path and run the adapter with a 5-minute budget. Only a successful result with \`status:"ok"\` and non-empty
\`agent_text\` supplies review text. Use \`reason\` and \`stderr_tail\` for diagnostics:

\`\`\`bash
: "\${PROMPT_FILE:?set PROMPT_FILE to the exact prompt path}"
CODEX_TIMEOUT_MS=300000 bun "\${PARAX_ROOT}/bin/parax-codex.ts" run review high < "$PROMPT_FILE" 2>"$PROMPT_FILE.err"
\`\`\`

After the call finishes or times out, set \`PROMPT_FILE\` to the same path in a separate Bash call.
If stderr capture started, read the diagnostic and remove both files:

\`\`\`bash
: "\${PROMPT_FILE:?set PROMPT_FILE to the exact prompt path}"
read_status=0
cat "$PROMPT_FILE.err" || read_status=$?
rm -f -- "$PROMPT_FILE" "$PROMPT_FILE.err" || exit $?
exit "$read_status"
\`\`\`

If writing the prompt fails or the Bash call stops before stderr capture begins, use the original error
and remove only files created by this attempt. Report diagnostic or cleanup errors separately. Keep a usable Codex result even if
reading the diagnostic or cleaning up fails.

Report the actual preparation or execution error before switching reviewers. For a timeout or an empty
response, say which happened. If a failed Codex call reports an authentication error
(\`auth\`, \`login\`, \`unauthorized\`, or \`API key\`), say that Codex authentication failed.

After acceptance, if Codex was skipped or unavailable, its prompt file could not be written or read,
or its call fails, times out, or returns no usable text, dispatch one fresh Claude subagent with the Agent tool. Give the subagent
the same complete prompt already in this session. If the subagent fails, times out,
or returns no usable text, say that the independent review is unavailable, set \`independentReviewEvidence\`
to \`null\`, and continue to Phase 4. Keep at most one usable result.

Show a usable result in full, verbatim, under \`SECOND OPINION (Codex):\` or \`SECOND OPINION (Claude subagent):\`.
Then summarize it in three to five bullets: where you agree, where you disagree and why, and whether the
challenged premise changes your recommendation. When the review challenges a confirmed premise, use
AskUserQuestion to let the user revise that premise or keep it. Use the premise the user chose when
comparing approaches in Phase 4. Record the review and the user's decision in \`independentReviewEvidence\`;
never treat the reviewer's opinion as the user's decision.

---`;
}
