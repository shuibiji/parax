// sf-gate.ts — bin 命令(P1 脊柱):跑某阶段门禁 → 退出码(SC-3/SC-9/SC-18)。
// 用法:bun sf-gate.ts <phase> <docPath> [--code]   phase ∈ case-review|implement|review|reflect
// 消费方契约:exit 0 = PASS;exit 1 = FAIL(stdout 打 prompt 提示缺哪步);exit 2 = 路径读不了。
// 门禁判据内联(单消费者:仅本命令用);共享契约走 lib/contracts.ts。
import { type GateVerdict, hasSection, failPrompt, type FailReason } from "../lib/contracts.ts";
import { readFileOrExit } from "../lib/read.ts";

export interface GateResult {
  verdict: GateVerdict;
  prompt?: string; // 仅 FAIL 时给"先运行哪个 skill"
}

/** SC-9:门禁 verdict → 进程退出码。PASS=0(继续),FAIL=1(缺前置/硬阻断)。内联自原 exit.ts(单消费者)。 */
export function verdictToExit(verdict: GateVerdict): number {
  return verdict === "PASS" ? 0 : 1;
}

const PASS: GateResult = { verdict: "PASS" };
function fail(reason: FailReason): GateResult {
  return { verdict: "FAIL", prompt: failPrompt(reason) };
}

/** case-review 门禁:需已审(## Approach Assessment)。PASS 后 skill 按有无 ## Scenarios 选 GENERATE/VALIDATE-REFRESH。 */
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

/** phase + doc 文本 + code 标志 → GateResult。未知 phase → 抛错(非零退出)。 */
function runGate(phase: string, doc: string, code: boolean): GateResult {
  switch (phase) {
    case "case-review":
      return caseReviewGate(doc);
    case "implement":
      return implementGate(doc, code);
    case "review":
      return reviewGate(doc);
    case "reflect":
      return reflectGate(doc, code);
    default:
      throw new RangeError(`sf-gate: unknown phase "${phase}" (case-review|implement|review|reflect)`);
  }
}

function main(): void {
  const phase = process.argv[2] ?? "";
  const docPath = process.argv[3] ?? "";
  const code = process.argv.includes("--code");
  const doc = readFileOrExit(docPath, "sf-gate");
  const result = runGate(phase, doc, code);
  if (result.verdict === "FAIL" && result.prompt) process.stdout.write(result.prompt);
  process.exit(verdictToExit(result.verdict));
}

if (import.meta.main) main();
