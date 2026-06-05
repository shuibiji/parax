// sf-refs.ts — bin 命令(P2):提取文本里的 SC/CN 引用(SC-2)。薄壳:读 file → parseRefs → JSON 数组。
// 用法:bun sf-refs.ts <file>   消费方契约:stdout = 去重保序的 ["SC-1","CN-2",...] JSON(exit 0)。
import { parseRefs } from "../contracts.ts";
import { readFileOrExit } from "./read.ts";

function main(): void {
  const text = readFileOrExit(process.argv[2] ?? "", "sf-refs");
  process.stdout.write(JSON.stringify(parseRefs(text)));
}

if (import.meta.main) main();
