/**
 * @fileoverview 评审产物的文件名规约:<type>-<YYYYMMDD-HHMMSS>.md(每次重评审一份独立文件)。
 * 重评审永不覆盖旧文件,只新增;"哪份最新"按文件名里的时间戳取最大(字符串序 = 时间序)。
 * type 即评审种类:autoplan(汇总) / plan-review / eng-review / 将来的 ui-review…
 * 纯文件名逻辑,不碰 fs;读判决由消费方配 machine-lines 做。
 */

/** 一份评审文件:种类 + 时间戳 + 原文件名。 */
export interface ReviewFile {
  type: string;   // autoplan / plan-review / eng-review / …
  dt: string;     // YYYYMMDD-HHMMSS
  file: string;   // 原文件名,如 plan-review-20260101-120000.md
}

/** 解析评审文件名 `<type>-<YYYYMMDD-HHMMSS>.md` → {type, dt, file};不符规约 → null。 */
export function parseReviewFile(name: string): ReviewFile | null {
  const m = name.match(/^(.+)-(\d{8}-\d{6})\.md$/);
  if (!m) {
    return null;
  }
  return { type: m[1]!, dt: m[2]!, file: name };
}

/** 从一堆文件名里,每个 type 取时间戳最大的那份(= 最新评审)。非评审文件忽略。 */
export function latestReviews(names: string[]): ReviewFile[] {
  const byType = new Map<string, ReviewFile>();
  for (const name of names) {
    const r = parseReviewFile(name);
    if (!r) {
      continue;
    }
    const prev = byType.get(r.type);
    // dt 是零填充的 YYYYMMDD-HHMMSS,字符串比较即时间先后
    if (!prev || r.dt > prev.dt) {
      byType.set(r.type, r);
    }
  }
  return [...byType.values()];
}

/** 给某 type 生成一份新评审文件名(盖当前时间戳)。供评审 skill 落盘前取名,避免 LLM 猜时间。 */
export function newReviewFile(type: string, dt: string): string {
  return `${type}-${dt}.md`;
}
