/**
 * @fileoverview 经验(Learning)的共享类型/常量 + 落盘路径。bin/learnings.ts 消费。
 */
import { projectDir } from "./paths.ts";

/** 每项目 learnings.jsonl(经验存档,一项目一份)。 */
export function learningsPath(slug: string): string {
  return `${projectDir(slug)}/learnings.jsonl`;
}

// 经验种类(search 按它过滤、stats 按它分组):
export const LEARNING_TYPES = [
  "pattern",       // 行得通的套路/模式
  "pitfall",       // 坑:容易犯的错
  "preference",    // 偏好:项目/用户倾向
  "architecture",  // 架构层面的认知
  "tool",          // 工具相关:用法/限制
  "operational",   // 运维/操作流程
  "investigation", // 调查发现:查问题得到的事实
] as const;
export type LearningType = (typeof LEARNING_TYPES)[number];

// 来源,决定置信度衰不衰减:observed/inferred 每 30 天 -1;user-stated/cross-model 不减。
export const LEARNING_SOURCES = [
  "observed",    // 代码里亲眼验证过 → 会衰减
  "user-stated", // 用户明确说的 → 不衰减
  "inferred",    // AI 推断、不确定 → 会衰减
  "cross-model", // 多模型一致 → 不衰减
] as const;
export type LearningSource = (typeof LEARNING_SOURCES)[number];

export interface Learning {
  skill?: string;          // 哪个 skill 攒的(出处);留作日后按 skill 过滤/展示,暂无代码消费
  type: LearningType;      // 种类;search 过滤 + stats 分组
  key: string;             // 短标识(kebab);同 key+type 去重留 ts 最新一条
  insight: string;         // 经验正文;search 命中目标之一
  confidence: number;      // 置信度 1-10;排序 + prune 阈值
  source?: LearningSource; // 来源;决定是否随时间衰减
  files?: string[];        // 涉及文件;search 命中目标 + 路径全失效则判过期可清理
  ts: string;              // 写入时盖的 ISO 日期;衰减/排序/去重都用它
}
