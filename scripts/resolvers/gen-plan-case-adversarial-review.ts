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
    return `Run this Case challenge after CASE preparation, save checks, and counter-evidence, before the
complete behavioral primary review. Use the latest complete strict Plan revision and the same complete
saved independent CASE from \`readPlanCase\`; do not use an embedded Plan CASE node. Give both reviewers the complete saved CASE body and \`PLAN_TEMP\`. Only if a reviewer needs a file, write that body once under this run's temporary directory and use the same absolute path for both reviews. After both reads, remove the copy if created; keep \`CASE_FILE\` as the durable reference.

Under Autoplan, reuse this run's preflight result and go directly to the phase challenge.
For a standalone Case review, run the preflight below.

${genPlanningVoicePreflight(ctx)}

${genPlanningVoicePass(ctx, "plan-case-review")}

Carry the observations and any usable outside opinions into the complete primary review for verification.
Retain the actual source, distinct findings count, consensus counts, and any limitations. If no usable outside opinion was obtained,
report that and continue the full review. Include the current host and selected agent with the source. Omit \`agent\` if there is no preflight receipt or the receipt has no \`agent\`. At completion the owning workflow writes an outside-voice
record only when a usable outside opinion was obtained.`;
}
