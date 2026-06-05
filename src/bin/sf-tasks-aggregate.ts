// sf-tasks-aggregate.ts — bin 命令(P2):合并多个 per-phase tasks.jsonl + 去重(SC-2)。
// 用法:bun sf-tasks-aggregate.ts [file...]
// 消费方契约:stdout = 合并去重后的 TaskRecord[] JSON(无文件 → []);exit 0。
import { aggregateFromFiles } from "../tasks.ts";

function main(): void {
  const files = process.argv.slice(2);
  process.stdout.write(JSON.stringify(aggregateFromFiles(files)));
}

if (import.meta.main) main();
