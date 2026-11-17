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

Check whether Codex is installed:

\`\`\`bash
command -v codex >/dev/null 2>&1 && echo "CODEX_AVAILABLE" || echo "CODEX_NOT_AVAILABLE"
\`\`\`

Whether or not Codex is installed, use AskUserQuestion to ask whether the user wants one independent review
before approaches are compared. If they decline, set \`independentReviewEvidence\` to \`null\` and continue to
Phase 4.

If they accept, assemble one structured summary as the review prompt: the requirement, the key answers with
relevant verbatim user quotes, the repository evidence, the related Plan selected for this discussion, the
external findings the user allowed, the confirmed premises, and the codebase context. Include the repository
root and every cited file path. The reviewer may read the repository, read-only. Start the prompt with this boundary:

> ${FILESYSTEM_BOUNDARY.replace(/\n/g, "\n> ")}

Then ask for four answers, direct and terse: the strongest interpretation of the requirement, the most
important missed evidence, the confirmed premise it challenges and what evidence would validate that
challenge (or \`none\` if it challenges no premise), and what to build first, what to defer, and how that
changes the approach comparison.

**When Codex is available,** write the prompt with the Write tool to a new unique file under
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/\`. In one Bash call with a 5-minute timeout (\`timeout: 300000\`), set
\`PROMPT_FILE\` to that exact path and run Codex. Its standard output is the review:

\`\`\`bash
: "\${PROMPT_FILE:?set PROMPT_FILE to the exact prompt path}"
REPO_ROOT=$(git rev-parse --show-toplevel) || exit $?
codex exec "$(cat "$PROMPT_FILE")" -C "$REPO_ROOT" -s read-only -c 'model_reasoning_effort="high"' -c 'web_search="cached"' < /dev/null 2>"$PROMPT_FILE.err"
\`\`\`

After that call completes or times out, read the error output in a separate Bash call with the same
\`PROMPT_FILE\`, then remove both files:

\`\`\`bash
: "\${PROMPT_FILE:?set PROMPT_FILE to the exact prompt path}"
cat "$PROMPT_FILE.err"
rm -f -- "$PROMPT_FILE" "$PROMPT_FILE.err"
\`\`\`

If a Codex run fails, times out, or returns no content, report the actual failure before using the Claude fallback.

When Codex is not
installed, or its run fails for any reason, or it times out, or it returns no content,
dispatch one fresh Claude subagent with the Agent tool and the same prompt.
When the error output contains \`auth\`, \`login\`, \`unauthorized\`, or \`API key\`, say that Codex authentication failed. If the subagent
also fails or times out, say that the independent review is unavailable, set \`independentReviewEvidence\` to
\`null\`, and continue to Phase 4. Keep at most one usable result.

Show a usable result in full, verbatim, under \`SECOND OPINION (Codex):\` or \`SECOND OPINION (Claude subagent):\`.
Then summarize it in three to five bullets: where you agree, where you disagree and why, and whether the
challenged premise changes your recommendation. When the review challenges a confirmed premise, use
AskUserQuestion to let the user revise that premise or keep it. Record the review and the user's decision in
\`independentReviewEvidence\`; never treat the reviewer's opinion as the user's decision.

---`;
}
