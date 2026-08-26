/**
 * @fileoverview 构建 Plan Case 阶段的独立复核说明
 */

import type {BuildContext} from "./index.ts";
import {
    genPlanningVoicePass,
    genPlanningVoicePreflight,
} from "./gen-planning-voice-protocol.ts";

/**
 * 生成 Plan Case 阶段的独立复核说明
 *
 * 由 plan-case Skill 在结构检查覆盖检查和反证检查后消费
 * @param ctx 构建上下文
 * @returns 独立复核说明
 */
export function genPlanCaseAdversarialReview(ctx: BuildContext): string {
    return `Run a fresh independent plan-case review after the inline structure, coverage, and
counter-evidence checks above. Those checks are the primary review; they do not replace this pass.

${genPlanningVoicePreflight(ctx)}

${genPlanningVoicePass(ctx, "plan-case")}

Retain the returned source and consensus counts for the outside-voice audit. The blind/contextual
participants use the complete common-base block, fixed ordering, challenge, and degradation behavior.`;
}
