/**
 * @fileoverview 构建 Plan 前提确认后的单次独立复核规则
 */

import type {BuildContext} from ".";

// 独立复核共用的输入和决定边界
const COMMON_REVIEW = `Ask whether the user wants one independent review before approaches are compared.
If they decline, set \`independentReviewEvidence\` to \`null\` and continue.

If they accept, give the reviewer one complete structured summary containing the requirement, repository
evidence, the related Plan selected for this discussion, external findings the user allowed, and the
confirmed premises. Include the repository root and every cited file path. The reviewer answers directly
from the supplied context, without opening repository files, using tools or skills, or delegating the review.
When the context does not establish a repository fact, the reviewer names the missing evidence instead of
investigating it.

Ask the reviewer for four things: the strongest interpretation of the requirement, the most important
missed evidence, any confirmed premise it challenges or \`none\`, and the consequence for the approach
comparison. Keep at most one usable review result. If no reviewer returns substantive findings, set
\`independentReviewEvidence\` to \`null\` and continue without claiming independent evidence.

Show a usable result before applying it. When it could change a confirmed premise, let the user keep the
premise, revise it, or investigate further. Record the review and the user's decision in
\`independentReviewEvidence\`; never treat the reviewer's opinion as the user's decision.`;

/**
 * 生成 Claude 宿主的 Codex 优先复核规则
 * @returns Codex 调用和 Claude 后备调用规则
 */
function claudeReview(): string {
    return `${COMMON_REVIEW}

When the user accepts the review, prefer one fresh Codex review when Codex reviews are enabled and
available. If it returns no usable result, use one fresh Claude subagent. Stop dispatching as soon as one
usable result returns, and never call more than one reviewer of either kind.`;
}

/**
 * 生成 Codex 宿主的原生独立复核规则
 * @returns Codex 子代理调用和 Claude 能力后备规则
 */
function codexReview(): string {
    return `${COMMON_REVIEW}

When the user accepts the review, use one fresh Codex reviewer. If it returns no usable result, use one
connected Claude reviewer when the current session provides that capability. Otherwise continue with
\`independentReviewEvidence\` set to \`null\`; do not substitute the authoring context or another Codex
reviewer.`;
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
