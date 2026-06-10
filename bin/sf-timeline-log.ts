// sf-timeline-log.ts — 追加一条 timeline 记录(gate-event 或 review-audit)。
// 用法:bun sf-timeline-log.ts <slug> <json>
// 消费方契约:event ∈ {gate-event, review-audit} → 追加到 projects/{slug}/timeline.jsonl(exit 0);
//   非法 JSON / 未知 event → stderr 报错 + exit 1(不写半条脏数据)。
// timeline schema + 读写内联(单消费者);路径走 lib/paths.ts,jsonl 走 lib/store.ts。
import { timelinePath } from "../lib/paths.ts";
import { appendJsonl } from "../lib/store.ts";

// 软日志:无代码消费任何字段,仅会话恢复时由 agent 读最近几条还原"走到哪、定了啥、剩啥"。
// event 只在写入时校验白名单,没有读取方按它分支。

// 阶段完成打点(plan 写)。
export interface GateEvent {
  ts: string;          // 时间戳(ISO)
  event: "gate-event"; // 类型:阶段完成
  branch: string;      // 当时的 git 分支
  decisions: string;   // 这阶段的关键决定
  remaining: string;   // 还剩什么没做
}
// 评审发生记录(autoplan/review 写)。
export interface ReviewAudit {
  ts: string;            // 时间戳(ISO)
  event: "review-audit"; // 类型:发生了一次评审
  skill: string;         // 哪个 skill 评审
  phase: string;         // 评审环节(如 code-review)
  mode?: "cold" | "pipeline"; // cold=独立/审计模式;pipeline=管线内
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
  try {
    appendTimeline(timelinePath(slug), rec as TimelineRecord);
  } catch {
    process.stderr.write(`sf-timeline-log: cannot write timeline for "${slug}"\n`);
    process.exit(2);
  }
}

if (import.meta.main) {main();}
