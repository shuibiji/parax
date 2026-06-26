/**
 * @fileoverview 列候选计划号(新→旧),供 skill 消歧。stdout=一行一个。
 * 用法: bun plan-list.ts <slug> <branch>
 */
import { readPlanDirNames } from "../lib/plan-engine.ts";
import { isPlanId, sanitizeBranch, planBranch } from "../lib/project-paths.ts";

const slug = process.argv[2] ?? "";
const rawBranch = (process.argv[3] ?? "").trim();
if (!slug) {
  process.stderr.write("plan-list: usage: plan-list.ts <slug> <branch>\n");
  process.exit(1);
}
if (!rawBranch) {
  process.stdout.write("");
  process.exit(0);
}
const branch = sanitizeBranch(rawBranch);
process.stdout.write(
  readPlanDirNames(slug)
    .filter(isPlanId)
    .filter((n) => planBranch(n) === branch)
    .sort((a, b) => b.slice(-15).localeCompare(a.slice(-15)))
    .join("\n"),
);
