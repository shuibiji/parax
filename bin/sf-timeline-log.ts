// sf-timeline-log.ts — 追加一条 timeline 记录(gate-event 或 review-audit)。
// 用法:bun sf-timeline-log.ts <slug> <json>
// 消费方契约:event ∈ {gate-event, review-audit} → 追加到 projects/{slug}/timeline.jsonl(exit 0);
//   非法 JSON / 未知 event → stderr 报错 + exit 1(不写半条脏数据)。
// timeline schema + 读写内联(单消费者);路径走 lib/paths.ts,jsonl 走 lib/file-helpers.ts。
import { timelinePath } from "../lib/paths.ts";
import { appendJsonl } from "../lib/file-helpers.ts";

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

/** 合法 event 白名单(判别联合的 tag)。 */
const EVENTS = new Set(["gate-event", "review-audit"]);

function main(): void {
  const slug = process.argv[2] ?? "";
  const raw = process.argv[3] ?? "";
  let rec: { event?: string };
  try {
    rec = JSON.parse(raw) as { event?: string };
  } catch {
    process.stderr.write("sf-timeline-log: invalid JSON\n");
    process.exit(1);
  }
  if (!rec.event || !EVENTS.has(rec.event)) {
    process.stderr.write(`sf-timeline-log: unknown event "${rec.event}" (gate-event|review-audit)\n`);
    process.exit(1);
  }
  // 按 event 类型校验必填字段(防 LLM 攒错数据静默落盘)
  const nonEmpty = (v: unknown): boolean => typeof v === "string" && v.trim().length > 0;
  if (rec.event === "gate-event") {
    const r = rec as unknown as Record<string, unknown>;
    if (!nonEmpty(r["ts"]) || !nonEmpty(r["branch"])) {
      process.stderr.write("sf-timeline-log: gate-event requires non-empty ts and branch\n");
      process.exit(1);
    }
  } else if (rec.event === "review-audit") {
    const r = rec as unknown as Record<string, unknown>;
    if (!nonEmpty(r["ts"]) || !nonEmpty(r["skill"]) || !nonEmpty(r["phase"])) {
      process.stderr.write("sf-timeline-log: review-audit requires non-empty ts, skill, and phase\n");
      process.exit(1);
    }
  }
  appendTimeline(timelinePath(slug), rec as TimelineRecord);
}

if (import.meta.main) {main();}
