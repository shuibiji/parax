// tasks.ts — Implementation Tasks(I6,SC-8)。聚合去重(复用 contracts.dedupTasks 按 id)+ phase 校验。
import { dedupTasks, TASK_PHASES, type TaskRecord } from "./contracts.ts";
import { readJsonl } from "./store.ts";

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
