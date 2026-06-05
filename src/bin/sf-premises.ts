// sf-premises.ts — bin 命令(P2):数 ## Premises 段的 confirmed/revised/rejected(SC-2,门禁式)。
// 用法:bun sf-premises.ts <docPath>
// 消费方契约:stdout = {confirmed,revised,rejected,total} JSON;total=0 → exit 1(premise gate 硬停),否则 exit 0。
import { readFileSync } from "node:fs";
import { countPremises } from "../contracts.ts";

function main(): void {
  const doc = readFileSync(process.argv[2] ?? "", "utf8");
  const counts = countPremises(doc);
  process.stdout.write(JSON.stringify(counts));
  process.exit(counts.total === 0 ? 1 : 0);
}

if (import.meta.main) main();
