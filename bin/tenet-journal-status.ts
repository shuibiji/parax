/**
 * @fileoverview 读台账评审状态(三态/陈旧检测/判决列表)。stdout=JSON。
 * 用法: bun journal-status.ts <plan-dir>
 */
import { scanJournal } from "../lib/journal-engine.ts";

const planDirPath = process.argv[2] ?? "";
const state = scanJournal(planDirPath);
if (state === null) {
  process.stderr.write(`journal-status: not a directory: "${planDirPath}"\n`);
  process.exit(1);
}
process.stdout.write(JSON.stringify(state));
