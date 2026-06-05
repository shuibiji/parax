// sf-tasks-aggregate.ts — bin 命令(P2):合并多个 per-phase tasks.jsonl + 去重(SC-8)。
// 用法:bun sf-tasks-aggregate.ts [file...]
// 消费方契约:stdout = 合并去重后的 TaskRecord[] JSON(无文件 → []);exit 0。
// 聚合逻辑内联(单消费者);dedup/phase 值集走 lib src/contracts.ts,jsonl 读走 lib src/store.ts。
import { dedupTasks, TASK_PHASES, type TaskRecord } from "../contracts.ts";
import { readJsonl } from "../store.ts";

export { TASK_PHASES, type TaskRecord };

/** phase 是否合法(含 review-fix)。 */
export function isValidPhase(phase: string): boolean {
  return (TASK_PHASES as readonly string[]).includes(phase);
}

/** 聚合多条 task 记录:按 id 去重(后者胜)。 */
export function aggregate<T extends TaskRecord>(records: T[]): T[] {
  return dedupTasks(records);
}

/** 从多个 per-phase jsonl 文件聚合(按文件顺序读入,后文件的同 id 覆盖)。 */
export function aggregateFromFiles(files: string[]): TaskRecord[] {
  const all: TaskRecord[] = [];
  for (const f of files) {
    for (const r of readJsonl(f) as TaskRecord[]) all.push(r);
  }
  return dedupTasks(all);
}

function main(): void {
  const files = process.argv.slice(2);
  process.stdout.write(JSON.stringify(aggregateFromFiles(files)));
}

if (import.meta.main) main();
