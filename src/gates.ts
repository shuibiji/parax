// gates.ts — 门禁判据(I4,SC-9/SC-18)。每个门禁只回 PASS/FAIL;FAIL 带 SC-14 统一提示。
// GENERATE/VALIDATE-REFRESH 是 skill 内部模式(不在此);"不适用" 由 routing 跳过(门禁不被调用)。
import { type GateVerdict, hasSection, failPrompt, type FailReason } from "./contracts.ts";

export interface GateResult {
  verdict: GateVerdict;
  prompt?: string; // 仅 FAIL 时给"先运行哪个 skill"
}

const PASS: GateResult = { verdict: "PASS" };
function fail(reason: FailReason): GateResult {
  return { verdict: "FAIL", prompt: failPrompt(reason) };
}

/** case-review 门禁:需已审(## Approach Assessment)。PASS 后由 skill 按有无 ## Scenarios 选 GENERATE/VALIDATE-REFRESH。 */
export function caseReviewGate(designText: string): GateResult {
  return hasSection(designText, "## Approach Assessment") ? PASS : fail("approach-assessment");
}

/** implement 门禁:需已审 + (code=true 时)## Scenarios。 */
export function implementGate(designText: string, code: boolean): GateResult {
  if (!hasSection(designText, "## Approach Assessment")) return fail("approach-assessment");
  if (code && !hasSection(designText, "## Scenarios")) return fail("scenarios");
  return PASS;
}

/** review 门禁:需 ## Implementation Notes。 */
export function reviewGate(designText: string): GateResult {
  return hasSection(designText, "## Implementation Notes") ? PASS : fail("implementation-notes");
}

/** reflect 条件门禁:code=true 需 ## Code Review;code=false 需 ## Approach Assessment。 */
export function reflectGate(designText: string, code: boolean): GateResult {
  if (code) return hasSection(designText, "## Code Review") ? PASS : fail("code-review");
  return hasSection(designText, "## Approach Assessment") ? PASS : fail("approach-assessment");
}
