/**
 * @fileoverview 审查清单命中率 CLI 入口。
 * 用法: bun checklist-stats.ts stats <slug>
 * 核心逻辑在 lib/checklist-engine.ts。
 */
import { checklistStats } from "../lib/checklist-engine.ts";

function dispatch(cmd: string): number {
  switch (cmd) {
    case "stats": {
      const slug = process.argv[3] ?? "";
      if (slug.trim().length === 0) {
        process.stderr.write("checklist-stats stats: <slug> is required\n");
        return 1;
      }
      for (const a of checklistStats(slug)) {
        process.stdout.write(
          `${a.checklist}: dispatches=${a.dispatches} findings=${a.findings} [${a.tag}]\n`,
        );
      }
      return 0;
    }
    default: {
      process.stderr.write(`checklist-stats: unknown subcommand "${cmd}" (stats)\n`);
      return 1;
    }
  }
}

function main(): void {
  process.exit(dispatch(process.argv[2] ?? ""));
}

if (import.meta.main) {
  main();
}
