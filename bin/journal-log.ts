/**
 * @fileoverview 追加一条台账记录。stdout=无,成功 exit 0。
 * 用法: bun journal-log.ts <plan-dir> <json>
 */
import { logDecision } from "../lib/journal-engine.ts";

const planDirPath = process.argv[2] ?? "";
const raw = process.argv[3] ?? "";
let record: unknown;
try {
  record = JSON.parse(raw);
} catch {
  process.stderr.write("journal-log: invalid JSON\n");
  process.exit(1);
}
if (record === null || typeof record !== "object") {
  process.stderr.write("journal-log: record must be a JSON object {type, status, ...}\n");
  process.exit(1);
}
try {
  logDecision(planDirPath, record as Record<string, unknown>);
} catch (e) {
  process.stderr.write(`journal-log: ${(e as Error).message}\n`);
  process.exit(1);
}
