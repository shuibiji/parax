// exit.ts — bin 层共用退出码 helper(SC-3,移自原 src/cli.ts)。
// 门禁 verdict → 进程退出码,唯一的退出码方案(SC-9:PASS→0 / FAIL→1)。
import type { GateVerdict } from "../contracts.ts";

/** SC-9:门禁 verdict → 进程退出码。PASS=0(继续),FAIL=1(缺前置/硬阻断)。 */
export function verdictToExit(verdict: GateVerdict): number {
  return verdict === "PASS" ? 0 : 1;
}
