/**
 * @fileoverview 构建 Plan 前提确认后的单次独立复核规则
 */

import type {BuildContext} from ".";

// 独立复核共用的完整输入和结果边界
const COMMON_REVIEW = `Run this only after the premises are confirmed and before approaches are compared.
Build one complete review packet containing the requirement, repository evidence, the related Plan content
chosen for this discussion, external findings the user allowed, and the confirmed premises. Include the
repository root and every cited file path. Use the Write tool to place the packet under
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp\` and retain its absolute path as
\`PLAN_REVIEW_PACKET\`; do not interpolate the packet through a shell heredoc.

Ask the reviewer to return four items: the strongest interpretation of the requirement, the most important
missed evidence, any confirmed premise it challenges or \`none\`, and the engineering consequence for the
later approach comparison. A review result is usable only when it contains non-empty substantive findings.

Keep at most one usable independent-review result. Once one usable result exists, do not call another
reviewer. If no reviewer returns usable output, set \`independentReviewEvidence\` to \`null\` and continue
without claiming independent evidence.

If the usable result challenges a confirmed premise in a way that could change the approaches, present the
finding and its evidence to the user. Let the user keep the premise, revise it, or investigate further. Apply
that decision to the conversation draft without running a second independent review. Preserve the usable
result and the user's decision in \`independentReviewEvidence\`.`;

/**
 * 生成 Claude 宿主的 Codex 优先复核规则
 * @returns Codex 调用和 Claude 后备调用规则
 */
function claudeReview(): string {
    return `${COMMON_REVIEW}

Try Codex first:

1. Read \`codex_reviews\` from ParaX config. When it is not disabled, run
   \`bun \${PARAX_ROOT}/bin/parax-codex.ts probe\` and require parsed \`exitCode: 0\`.
2. When Codex is available, run
   \`bun \${PARAX_ROOT}/bin/parax-codex.ts run review high < "$PLAN_REVIEW_PACKET"\`.
   Use an outer Bash timeout of 360000 ms. Only parsed \`status: "ok"\` with non-empty
   \`agent_text\` is usable. Treat disabled or unavailable Codex the same as an unusable result.
3. If Codex returns a usable result, keep it and stop the review dispatch.
4. Only when Codex returns no usable result, invoke one fresh Claude subagent with the Agent tool in the
   foreground. Give it only the absolute review-packet path and require it to read the packet before
   replying. Do not invoke more than one Claude subagent.
5. Remove the temporary packet after the attempted calls have finished. Report a cleanup failure without
   discarding usable review evidence.`;
}

/**
 * 生成 Codex 宿主的原生独立复核规则
 * @returns Codex 子代理调用和 Claude 能力后备规则
 */
function codexReview(): string {
    return `${COMMON_REVIEW}

Try a fresh Codex reviewer first:

1. Call \`spawn_agent\` with the complete review instruction as \`message\` and
   \`fork_context: false\`. Save the returned id as \`PLAN_REVIEW_AGENT_ID\`.
2. Call \`wait_agent\` with \`targets: [PLAN_REVIEW_AGENT_ID]\` and
   \`timeout_ms: 300000\`. If the task is still active after a timeout, wait again instead of polling.
3. If the terminal output is usable, keep it and stop the review dispatch.
4. Only when Codex returns no usable result, use one Claude-capable subagent supplied by the current
   session when such a connected capability exists. If no Claude-capable subagent is available, retain
   \`independentReviewEvidence: null\`; do not substitute the authoring context or a second Codex call.
5. Remove the temporary packet after the attempted calls have finished. Report a cleanup failure without
   discarding usable review evidence.`;
}

/**
 * 生成 Plan 阶段宿主感知的单次独立复核规则
 *
 * 由 plan Skill 在前提确认后和方案比较前消费
 * @param ctx 构建上下文
 * @returns 当前宿主的独立复核规则
 */
export function genPlanIndependentReview(ctx: BuildContext): string {
    return (ctx.hostName ?? "claude") === "codex" ? codexReview() : claudeReview();
}
