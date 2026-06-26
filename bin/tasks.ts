/**
 * @fileoverview 实现任务清单 CLI 入口。
 * 用法: bun tasks.ts <cmd> ...
 * 核心逻辑在 lib/task-core.ts。
 */
import { emitTask, aggregateTasks } from "../lib/task-core.ts";

function dispatch(cmd: string): number {
  switch (cmd) {
    case "emit": {
      const planDirPath = process.argv[3] ?? "";
      const phase = process.argv[4] ?? "";
      const raw = process.argv[5] ?? "";
      let record: unknown;
      try { record = JSON.parse(raw); } catch { process.stderr.write("tasks emit: invalid JSON\n"); return 1; }
      if (record === null || typeof record !== "object") { process.stderr.write("tasks emit: record must be a JSON object\n"); return 1; }
      try { emitTask(planDirPath, phase, record as Record<string, unknown>); } catch (e) { process.stderr.write(`tasks emit: ${(e as Error).message}\n`); return 1; }
      return 0;
    }
    case "aggregate": { process.stdout.write(aggregateTasks(process.argv[3] ?? "")); return 0; }
    default: { process.stderr.write(`tasks: unknown subcommand "${cmd}" (emit|aggregate)\n`); return 1; }
  }
}
function main(): void { process.exit(dispatch(process.argv[2] ?? "")); }
if (import.meta.main) { main(); }
