// timeline.ts — 每项目 timeline.jsonl(I3,SC-10)。判别联合:gate-event | review-audit(G 方案)。
import { appendJsonl, readJsonl } from "./store.ts";

export interface GateEvent {
  ts: string;
  event: "gate-event";
  branch: string;
  decisions: string;
  remaining: string;
}

export interface ReviewAudit {
  ts: string;
  event: "review-audit";
  skill: string;
  phase: string;
  mode?: "cold" | "pipeline";
}

export type TimelineRecord = GateEvent | ReviewAudit;

/** 追加一条 timeline 记录(gate-event 或 review-audit)。 */
export function appendTimeline(file: string, rec: TimelineRecord): void {
  appendJsonl(file, rec);
}

/** 读全部 timeline 记录。 */
export function readTimeline(file: string): TimelineRecord[] {
  return readJsonl(file) as TimelineRecord[];
}
