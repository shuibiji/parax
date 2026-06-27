/**
 * @fileoverview 查当前分支的最新计划号。stdout=计划号;无→空串。
 * 用法: bun plan-current.ts <slug> <branch>
 */
import { latestPlanForBranch, readPlanDirNames } from "../lib/plan-engine.ts";
import { sanitizeBranch } from "../lib/project-paths.ts";

const slug = process.argv[2] ?? "";
const rawBranch = (process.argv[3] ?? "").trim();
if (!slug) {
  process.stderr.write("plan-current: usage: plan-current.ts <slug> <branch>\n");
  process.exit(1);
}
if (!rawBranch) {
  process.stdout.write("");
  process.exit(0);
}
process.stdout.write(latestPlanForBranch(readPlanDirNames(slug), sanitizeBranch(rawBranch)) ?? "");
