/**
 * @fileoverview plan 阶段核心逻辑:计划号构造/定位/指纹/建夹。
 * 被 plan-init / plan-hash / plan-current / plan-list 等命令共享。
 * 不含 CLI 分发——CLI 胶水在各 bin/tenet-plan-*.ts 里。
 */
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { planDir, isPlanId, projectDir, sanitizeBranch, planBranch } from "./project-paths.ts";
import { getTimestamp, isValidTimestamp } from "./plan-timestamp.ts";
import { expandTilde } from "./files.ts";

/** 计划号的三段构成(USER / BRANCH / 秒级 datetime)。 */
export interface PlanIdParts {
  user: string;
  branch: string;
  datetime: string;
}

/** plan.md 的必备段名,供 substance-hash + scenario-checks + gen-plan-sections 共用。 */
export const PLAN_SECTIONS: ReadonlySet<string> = new Set([
  "## Problem Statement",
  "## Status Quo",
  "## Existing Architecture",
  "## Premises",
  "## Cross-Model Perspective",
  "## Constraints",
  "## Narrowest Wedge",
  "## Approaches Considered",
  "## Recommended Approach",
  "## Risks & Drawbacks",
  "## Dependencies",
  "## Open Questions",
]);

/** plan 实质内容段(排除 REVIEW REPORT 等附录,评审追加不改变指纹)。 */
const PLAN_SUBSTANCE_SECTIONS: readonly string[] = [
  ...PLAN_SECTIONS,
  "## Implementation Contract",
  "## Failure Modes",
  "## Implementation Tasks",
];

/**
 * 构造计划号:{USER}-{BRANCH}-{YYYYMMDD}-{HHMMSS}。
 * @throws RangeError branch 缺或格式非法 / datetime 不符合全局时间规约
 */
export function buildPlanId(parts: PlanIdParts): string {
  if (!parts.branch || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(parts.branch)) {
    throw new RangeError(
      `buildPlanId: branch required (lowercase kebab), got "${parts.branch ?? "missing"}"`,
    );
  }
  if (!isValidTimestamp(parts.datetime)) {
    throw new RangeError(
      `buildPlanId: datetime must be a real calendar time YYYYMMDD-HHMMSS, got "${parts.datetime}"`,
    );
  }
  const user = sanitizeUser(parts.user).toLowerCase();
  return `${user}-${parts.branch}-${parts.datetime}`;
}

/** 从一组夹名里取 datetime 最新的合法计划号;无合法项 → null。 */
export function getLatestPlanId(names: string[]): string | null {
  const valid = names.filter(isPlanId).sort((a, b) => a.slice(-15).localeCompare(b.slice(-15)));
  return valid.length ? valid[valid.length - 1]! : null;
}

/** 某分支上的当前计划 = BRANCH 段匹配且 datetime 最新;无 → null。 */
export function latestPlanForBranch(names: string[], branch: string): string | null {
  return getLatestPlanId(names.filter((n) => planBranch(n) === branch));
}

/** 围栏感知地取某 `## ` 段的正文:围栏里的 `## ` 不算段边界。指纹用。 */
export function fenceAwareSectionBody(doc: string, header: string): string | null {
  const lines = doc.split("\n");
  let inFence = false;
  let start = -1;
  const out: string[] = [];
  for (const line of lines) {
    const isFence = /^```/.test(line.trim());
    if (start < 0) {
      if (!inFence && line.trim() === header) {
        start = 0;
      } else {
        if (isFence) {
          inFence = !inFence;
        }
        continue;
      }
      if (isFence) {
        inFence = !inFence;
      }
      continue;
    }
    if (!inFence && /^##\s/.test(line)) {
      break;
    }
    out.push(line);
    if (isFence) {
      inFence = !inFence;
    }
  }
  return start < 0 ? null : out.join("\n");
}

/** plan 实质内容的指纹(sha256 前 16 位),排除 REVIEW REPORT 等附录。 */
export function planSubstanceHash(doc: string): string {
  const parts = PLAN_SUBSTANCE_SECTIONS.map(
    (sec) => `${sec}\n${(fenceAwareSectionBody(doc, sec) ?? "").trim()}`,
  );
  return createHash("sha256").update(parts.join("\n\n")).digest("hex").slice(0, 16);
}

/** USER 槽消毒:内部 `-`/空白/斜杠 → `_`,再剔除非安全字符。 */
function sanitizeUser(value: string): string {
  const cleaned = value.replace(/[-/\s]+/g, "_").replace(/[^A-Za-z0-9_]/g, "");
  return cleaned.length ? cleaned : "anon";
}

/** 读项目夹下所有子夹名(候选计划号);夹不存在 → 空数组。 */
export function readPlanDirNames(slug: string): string[] {
  try {
    return readdirSync(expandTilde(projectDir(slug)), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch (e) {
    // 首跑时项目夹不存在(ENOENT)是正常,静默回空;目录存在却读不了(权限/类型错)才出声
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      process.stderr.write(`[warn] readPlanDirNames: ${(e as Error).message}\n`);
    }
    return [];
  }
}

/** 非递归建夹:父目录可 recursive 先备好,计划夹本身必须独占新建。 */
export function makePlanDir(slug: string, planId: string): boolean {
  mkdirSync(expandTilde(projectDir(slug)), { recursive: true });
  try {
    mkdirSync(expandTilde(planDir(slug, planId)));
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") {
      return false;
    }
    throw e;
  }
}

/** 秒级时间戳 +n 秒(撞名重取用)。 */
export function bumpSeconds(datetime: string, n: number): string {
  const m = datetime.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/);
  if (!m) {
    throw new RangeError(`bumpSeconds: datetime must be YYYYMMDD-HHMMSS, got "${datetime}"`);
  }
  const d = new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]! + n);
  return getTimestamp(d);
}

/** 生成计划号并建夹。成功 → {id};失败 → {error}。 */
export function createPlan(
  slug: string,
  branch: string,
  user: string,
  givenDt: string | undefined,
): { id: string } | { error: string } {
  if (slug.trim().length === 0) {
    return { error: "slug must be non-empty" };
  }
  const safeBranch = sanitizeBranch(branch);
  let planId: string;
  try {
    planId = buildPlanId({ user, branch: safeBranch, datetime: givenDt ?? getTimestamp() });
  } catch (e) {
    return { error: (e as Error).message };
  }
  try {
    if (makePlanDir(slug, planId)) {
      return { id: planId };
    }
    if (givenDt !== undefined) {
      return { error: `plan dir already exists: ${planId}` };
    }
    for (let i = 1; i <= 3; i++) {
      const retry = buildPlanId({
        user,
        branch: safeBranch,
        datetime: bumpSeconds(planId.slice(-15), i),
      });
      if (makePlanDir(slug, retry)) {
        return { id: retry };
      }
    }
    return { error: `plan dir collision not resolvable: ${planId}` };
  } catch (e) {
    // mkdir 的非 EEXIST 错(EACCES/ENOSPC 等)收进 {error} 契约,让 plan-init 打印可操作信息而非裸抛栈
    return { error: `cannot create plan dir: ${(e as Error).message}` };
  }
}
