// sf-learnings-log.ts — 写入一条经验(闸1:校验 + 盖 ts + 追加 jsonl)。
// 用法:bun sf-learnings-log.ts <slug> <json>
import { learningsPath } from "../lib/paths.ts";
import { appendJsonl } from "../lib/file-helpers.ts";

export const LEARNING_TYPES = [
  "pattern", "pitfall", "preference", "architecture", "tool", "operational", "investigation",
] as const;
export type LearningType = (typeof LEARNING_TYPES)[number];
export const LEARNING_SOURCES = ["observed", "user-stated", "inferred", "cross-model"] as const;
export type LearningSource = (typeof LEARNING_SOURCES)[number];

export interface Learning {
  skill?: string;
  type: LearningType;
  key: string;
  insight: string;
  confidence: number;
  source?: LearningSource;
  files?: string[];
  ts: string;
}

function validate(rec: Omit<Learning, "ts">): void {
  if (!LEARNING_TYPES.includes(rec.type)) {throw new RangeError(`learning: illegal type "${rec.type}"`);}
  if (!/^[a-z0-9_-]+$/.test(rec.key)) {throw new RangeError("learning: key must be kebab-case");}
  if (!Number.isInteger(rec.confidence) || rec.confidence < 1 || rec.confidence > 10) {throw new RangeError("learning: confidence must be int 1-10");}
  if (!rec.insight || rec.insight.trim().length === 0) {throw new RangeError("learning: insight required");}
  if (rec.source && !LEARNING_SOURCES.includes(rec.source)) {throw new RangeError("learning: illegal source");}
}

export function logLearning(file: string, rec: Omit<Learning, "ts">): void {
  validate(rec);
  const ts = new Date().toISOString().slice(0, 10);
  appendJsonl(file, { ...rec, ts });
}

function main(): void {
  const slug = process.argv[2] ?? "";
  const rec = JSON.parse(process.argv[3] ?? "{}") as Omit<Learning, "ts">;
  logLearning(learningsPath(slug), rec);
}

if (import.meta.main) {main();}
