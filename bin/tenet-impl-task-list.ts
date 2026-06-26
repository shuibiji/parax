/**
 * @fileoverview 从 plan-dir 下所有 tasks-*.jsonl 读取、去重、排序,渲染为 markdown 任务清单。
 * 用法: bun tenet-impl-task-list.ts <plan-dir>
 */
import { aggregateTasks } from "../lib/task-store.ts";

const planDir = process.argv[2] ?? "";

// plan-dir 为空 → 拒绝(底层 aggregateTasks 还会走 assertAbsolutePlanDir 再拦一道)
if (!planDir) {
  process.stderr.write("impl-task-list: <plan-dir> is required\n");
  process.exit(1);
}

process.stdout.write(aggregateTasks(planDir));
