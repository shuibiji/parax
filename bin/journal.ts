/**
 * @fileoverview 计划流水台账 CLI 入口(多命令分发)。
 * 用法: bun journal.ts <cmd> ...
 * 核心逻辑在 lib/journal-core.ts。
 */
import { getTimestamp } from "../lib/plan-timestamp.ts";
import { scanDecisions, logDecision } from "../lib/journal-core.ts";

function dispatch(cmd: string): number {
  switch (cmd) {
    case "status": {
      const planDirPath = process.argv[3] ?? "";
      const state = scanDecisions(planDirPath);
      if (state === null) { process.stderr.write(`journal status: not a directory: "${planDirPath}"\n`); return 1; }
      process.stdout.write(JSON.stringify(state));
      return 0;
    }
    case "log": {
      const planDirPath = process.argv[3] ?? "";
      const raw = process.argv[4] ?? "";
      let record: unknown;
      try { record = JSON.parse(raw); } catch { process.stderr.write(`journal log: invalid JSON: ${raw}\n`); return 1; }
      if (record === null || typeof record !== "object") { process.stderr.write("journal log: record must be a JSON object {type, status, ...}\n"); return 1; }
      try { logDecision(planDirPath, record as Record<string, unknown>); } catch (e) { process.stderr.write(`journal log: ${(e as Error).message}\n`); return 1; }
      return 0;
    }
    case "name": {
      const type = process.argv[3] ?? "";
      if (type !== "review") { process.stderr.write(`journal name: illegal type "${type}" (allowed: review)\n`); return 1; }
      process.stdout.write(`review-${getTimestamp()}.md`);
      return 0;
    }
    default: { process.stderr.write(`journal: unknown subcommand "${cmd}" (status|log|name)\n`); return 1; }
  }
}
function main(): void { process.exit(dispatch(process.argv[2] ?? "")); }
if (import.meta.main) { main(); }
