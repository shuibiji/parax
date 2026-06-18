/**
 * @fileoverview 评审产物的纯逻辑:文件名规约的解析/取最新 + 判决行解析。
 * 文件名规约 `<type>-<YYYYMMDD-HHMMSS>.md`,重评审只新增不覆盖,取时间戳最大者为最新。
 * 判决行解析防"正文示例误开门禁":先剥代码围栏,再要求恰好一条 Verdict(0 或多条 → null)。
 */


/** 一份评审文件:种类 + 时间戳 + 原文件名。 */
interface ReviewFile {
  type: string;
  dt: string;
  file: string;
}

/** 解析评审文件名 `<type>-<YYYYMMDD-HHMMSS>.md` → {type, dt, file};不符规约 → null。 */
function parseReviewFile(name: string): ReviewFile | null {
  const m = name.match(/^(.+)-(\d{8}-\d{6})\.md$/);
  if (!m) {
    return null;
  }
  return { type: m[1]!, dt: m[2]!, file: name };
}

/** 从一堆文件名里,每个 type 取时间戳最大的那份(= 最新评审)。非评审文件忽略。 */
export function getLatestReviews(names: string[]): ReviewFile[] {
  const byType = new Map<string, ReviewFile>();
  for (const name of names) {
    const r = parseReviewFile(name);
    if (!r) {
      continue;
    }
    const prev = byType.get(r.type);
    if (!prev || r.dt > prev.dt) {
      byType.set(r.type, r);
    }
  }
  return [...byType.values()];
}

/**
 * 评审判决:顶格 `Verdict: <value>`。
 * 计划评审(plan-review/eng-review/autoplan):PASS | PASS_WITH_CONCERNS | FAIL。
 * 终审(review):APPROVE | BLOCKED(APPROVE 才落盘,BLOCKED 不写文件)。
 */
export type ReviewVerdict = "PASS" | "PASS_WITH_CONCERNS" | "FAIL" | "APPROVE" | "BLOCKED";

/**
 * 从评审文件正文解析判决行。
 * @returns 判决值;无判决行/冲突多条 → null(调用方按"评审未收尾"处理,不默认放行)
 */
/** 剥掉 ``` 围栏代码块:围栏里的内容是引文,不进判据。 */
function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

export function parseReviewVerdict(text: string): ReviewVerdict | null {
  const hits = [...stripFences(text).matchAll(/^Verdict: (PASS_WITH_CONCERNS|PASS|FAIL|APPROVE|BLOCKED)$/gm)];
  return hits.length === 1 ? (hits[0]![1]! as ReviewVerdict) : null;
}
