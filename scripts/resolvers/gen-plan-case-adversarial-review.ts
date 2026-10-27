/**
 * @fileoverview 构建 Plan Case Review 阶段的独立复核说明
 */

import type {BuildContext} from ".";
import {
    genPlanningVoicePass,
    genPlanningVoicePreflight,
} from "./gen-planning-voice-protocol.ts";

/**
 * 生成 Plan Case Review 阶段的独立复核说明
 *
 * 由 plan-case-review 在准备检查和反证后、完整主审前消费
 * @param ctx 构建上下文
 * @returns 独立复核说明
 */
export function genPlanCaseAdversarialReview(ctx: BuildContext): string {
    return `Run a fresh independent plan-case-review after actual CASE preparation, save checks, and
counter-evidence, before the complete behavioral primary review. Read the latest complete strict Plan
revision and the same complete saved independent CASE at their exact paths; do not use an embedded Plan
CASE node. Preparation checks are not the completed primary review. Keep the blind input free of primary-session
analysis; contextual input contains only preparation observations, actual decisions, and open questions
already available now, never conclusions from the primary review that has not run.

${genPlanningVoicePreflight(ctx)}

${genPlanningVoicePass(ctx, "plan-case-review")}

Retain the returned source and consensus counts for the outside-voice audit. The blind/contextual
participants use the complete common-base block, fixed ordering, challenge, and degradation behavior.
Pass their actual opinions into the subsequent complete primary review for verification; no outside opinion
replaces that review. If neither voice is usable, say no outside opinion was obtained and still perform
that full review. The owning workflow writes the audit during its normal completion, not as another pass.`;
}
