import type {BuildContext} from "./index.ts";
import {
    genPlanningVoicePass,
    genPlanningVoicePreflight,
} from "./planning-voice-protocol.ts";

export function genPlanCaseAdversarialReview(ctx: BuildContext): string {
    return `Run this plan-case review the same way whether invoked directly or from \`autoplan\`.
The inline structure, coverage, and counter-evidence checks above are the primary review; they do
not replace the independent pass. If the caller already ran planning outside-voice preflight,
reuse that result instead of probing again.

${genPlanningVoicePreflight(ctx)}

${genPlanningVoicePass(ctx, "plan-case")}

Retain the returned source and consensus counts for the caller's audit. Direct and embedded runs
use the same participants, shared prompt, ordering, challenge, and degradation behavior.`;
}
