// sf-coverage.ts — bin 命令(P2):SC/CN 覆盖率(SC-2)。薄壳:读 doc+scenarios → coverageReport → JSON。
// 用法:bun sf-coverage.ts <docPath> <scenariosPath>
// 消费方契约:stdout = {covered[],uncovered[]} JSON(exit 0;覆盖缺口由调用方决策,不在此处给退出码)。
import { coverageReport } from "../traceability.ts";
import { readFileOrExit } from "./read.ts";

function main(): void {
  const doc = readFileOrExit(process.argv[2] ?? "", "sf-coverage");
  const scenarios = readFileOrExit(process.argv[3] ?? "", "sf-coverage");
  process.stdout.write(JSON.stringify(coverageReport(doc, scenarios)));
}

if (import.meta.main) main();
