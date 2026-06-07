// learnings-types.ts — 经验(Learning)的共享类型/常量。sf-learnings-log 与 sf-learnings-search 共用。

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
  confidence: number; // 1-10
  source?: LearningSource;
  files?: string[];
  ts: string; // ISO date,盖于 log 时,供衰减
}
