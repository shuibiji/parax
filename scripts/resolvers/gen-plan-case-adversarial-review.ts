import type {BuildContext} from "./index.ts";
import {
    genPlanningVoicePass,
    genPlanningVoicePreflight,
} from "./planning-voice-protocol.ts";

export function genPlanCaseAdversarialReview(ctx: BuildContext): string {
    return `Run a fresh independent plan-case review after the inline structure, coverage, and
counter-evidence checks above. Those checks are the primary review; they do not replace this pass.

${genPlanningVoicePreflight(ctx)}

${genPlanningVoicePass(ctx, "plan-case")}

Retain the returned source and consensus counts for the outside-voice audit. The blind/contextual
participants use the complete common-base block, fixed ordering, challenge, and degradation behavior.`;
}
