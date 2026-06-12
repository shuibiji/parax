// gen-preamble-triage.ts — preamble 段:测试失败分诊(TIER3 重型工序+)。
export function genPreambleTriage(): string {
  return "On test failure, triage in-branch vs pre-existing before stopping.";
}
