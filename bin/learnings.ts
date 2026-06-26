/**
 * @fileoverview 经验库 CLI 入口(多命令分发)。
 * 用法: bun learnings.ts <cmd> ...
 * 核心逻辑在 lib/learning-core.ts。
 */
import { learningsPath, logLearning, searchLearnings, statsLearnings, exportMarkdown, pruneLearnings, type LearningType } from "../lib/learning-core.ts";

function dispatch(cmd: string): number {
  const slug = process.argv[3] ?? "";
  const file = learningsPath(slug);
  switch (cmd) {
    case "log": {
      let rec: Record<string, unknown>;
      try { rec = JSON.parse(process.argv[4] ?? "{}") as Record<string, unknown>; } catch { process.stderr.write("learnings log: invalid JSON\n"); return 1; }
      try { logLearning(file, rec as Parameters<typeof logLearning>[1]); } catch (e) { process.stderr.write(`learnings log: ${(e as Error).message}\n`); return 1; }
      return 0;
    }
    case "search": {
      let limit = 10; let type: LearningType | undefined;
      for (let i = 4; i < process.argv.length; i++) {
        if (process.argv[i] === "--limit" && i + 1 < process.argv.length) { limit = parseInt(process.argv[i + 1]!, 10) || 10; i++; }
        else if (process.argv[i] === "--type" && i + 1 < process.argv.length) { type = process.argv[i + 1] as LearningType; i++; }
      }
      process.stdout.write(JSON.stringify(searchLearnings(file, { query: process.argv[4] ?? "", limit, type })));
      return 0;
    }
    case "stats": { process.stdout.write(JSON.stringify(statsLearnings(file))); return 0; }
    case "export": { process.stdout.write(exportMarkdown(file)); return 0; }
    case "prune": { process.stdout.write(JSON.stringify(pruneLearnings(file))); return 0; }
    default: { process.stderr.write(`learnings: unknown subcommand "${cmd}" (log|search|stats|export|prune)\n`); return 1; }
  }
}
function main(): void { process.exit(dispatch(process.argv[2] ?? "")); }
if (import.meta.main) { main(); }
