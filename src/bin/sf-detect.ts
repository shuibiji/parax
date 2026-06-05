// sf-detect.ts — bin 命令(P2):判定设计文档是否代码工作(SC-2)。薄壳:读 doc → detectCode → JSON。
// 用法:bun sf-detect.ts <docPath>   消费方契约:stdout = {code,codeHits,writingHits} JSON(exit 0)。
import { readFileSync } from "node:fs";
import { detectCode } from "../detection.ts";

function main(): void {
  const doc = readFileSync(process.argv[2] ?? "", "utf8");
  process.stdout.write(JSON.stringify(detectCode(doc)));
}

if (import.meta.main) main();
