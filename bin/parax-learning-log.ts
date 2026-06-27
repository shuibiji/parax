/** 追加一条经验。 用法: bun learning-log.ts <slug> <json> */
import { learningsPath, logLearning } from "../lib/learning-store.ts";
const slug = process.argv[2] ?? "";
const file = learningsPath(slug);
let rec: Record<string, unknown>;
try {
  rec = JSON.parse(process.argv[3] ?? "{}") as Record<string, unknown>;
} catch {
  process.stderr.write("learning-log: invalid JSON\n");
  process.exit(1);
}
try {
  logLearning(file, rec as Parameters<typeof logLearning>[1]);
} catch (e) {
  process.stderr.write(`learning-log: ${(e as Error).message}\n`);
  process.exit(1);
}
