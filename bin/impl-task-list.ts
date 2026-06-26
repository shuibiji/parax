/**
 * @fileoverview 聚合任务清单 → markdown。stdout=markdown。 用法: bun impl-task-list.ts <plan-dir>
 */
import { aggregateTasks } from "../lib/task-store.ts";

const planDir = process.argv[2] ?? "";
if (!planDir) { process.stderr.write("impl-task-list: <plan-dir> is required\n"); process.exit(1); }
process.stdout.write(aggregateTasks(planDir));
