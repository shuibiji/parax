/**
 * @fileoverview 聚合任务清单 → markdown。stdout=markdown。 用法: bun impl-task-list.ts <plan-dir>
 */
import { aggregateTasks } from "../lib/task-core.ts";

process.stdout.write(aggregateTasks(process.argv[2] ?? ""));
