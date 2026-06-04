// cli.ts — 薄入口(I10)。把门禁 verdict 翻成退出码(SC-9:PASS→0 / FAIL→1)。
// 完整的 {{PREAMBLE}} 组装(D1 内联 bash 端口)随 I13 build 落;这里先放退出码翻译这一确定性核心。
import type { GateVerdict } from "./contracts.ts";

/** SC-9:门禁 verdict → 进程退出码。PASS=0(继续),FAIL=1(缺前置/硬阻断)。 */
export function verdictToExit(verdict: GateVerdict): number {
  return verdict === "PASS" ? 0 : 1;
}
