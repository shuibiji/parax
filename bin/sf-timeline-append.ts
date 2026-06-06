// sf-timeline-append.ts — bin 命令(P3,SC-8/SC-10 schema-safe):追加一条 timeline 记录。
// 用法:bun sf-timeline-append.ts <slug> <json>
// 消费方契约:event ∈ {gate-event, review-audit} → 追加到 projects/{slug}/timeline.jsonl(exit 0);
//   非法 JSON / 未知 event → stderr 报错 + exit 1(不写半条脏数据)。
// timeline schema + 读写内联(单消费者);路径走 lib/paths.ts,jsonl 走 lib/store.ts。
import { timelinePath } from "../lib/paths.ts";
import { appendJsonl, readJsonl } from "../lib/store.ts";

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

/** 合法 event 白名单(判别联合的 tag)。 */
const EVENTS = new Set(["gate-event", "review-audit"]);

function main(): void {
  const slug = process.argv[2] ?? "";
  const raw = process.argv[3] ?? "";
  let rec: { event?: string };
  try {
    rec = JSON.parse(raw) as { event?: string };
  } catch {
    process.stderr.write("sf-timeline-append: invalid JSON\n");
    process.exit(1);
  }
  if (!rec.event || !EVENTS.has(rec.event)) {
    process.stderr.write(`sf-timeline-append: unknown event "${rec.event}" (gate-event|review-audit)\n`);
    process.exit(1);
  }
  appendTimeline(timelinePath(slug), rec as TimelineRecord);
}

if (import.meta.main) main();
