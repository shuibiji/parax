/**
 * @fileoverview SF 数据布局的公共地基:数据根 + 项目目录 + 计划号校验 + 计划夹路径。
 * 这是所有项目级/计划级路径的共同根(各业务的散文件路径建在 projectDir 上,住各自业务文件)。
 * 返回规范形式(以 ~/.strictest-father 为根);真实 fs 使用时由 fs.ts 展开 ~。
 */

/** 规范数据根。波浪号形式;I/O 边界负责展开为 $HOME。 */
export const DATA_ROOT = "~/.strictest-father";

/** 某项目目录。slug 先 sanitize:剔除非安全字符 + 去首尾点/横线,防 `../`、`.`、`...` 逃到 projects 根。 */
export function projectDir(slug: string): string {
  const cleaned = slug
    .replace(/[^a-zA-Z0-9._-]/g, "-") // 非安全字符 → -
    .replace(/\.\./g, "--")           // 连续点 → --
    .replace(/^[-.]+|[-.]+$/g, "");    // 去首尾点/横线(纯点号 → 空)
  const safe = cleaned.length ? cleaned : "unknown";
  return `${DATA_ROOT}/projects/${safe}`;
}

// 计划号形状:USER-BRANCH-YYYYMMDD-HHMMSS(分支名必填;单一真相)。
// USER 槽消毒后全小写(夹名统一小写)。BRANCH = [a-z0-9]([a-z0-9-]*[a-z0-9])?
const PLAN_ID_RE = /^[a-z0-9_]+-[a-z0-9]([a-z0-9-]*[a-z0-9])?-\d{8}-\d{6}$/;

/** 是否合法计划号(夹名/CLI 参数/supersedes 指针的格式校验都走这一个真相)。 */
export function isPlanId(s: string): boolean {
  return PLAN_ID_RE.test(s);
}

/** 某计划夹目录。计划号非法 → RangeError(调用方按参数错处理)。
 *  严格闭集校验而非消毒:计划号来自 CLI 参数/夹名,格式不对就该拒,静默改写会让定位指错夹。 */
export function planDir(slug: string, planId: string): string {
  if (!isPlanId(planId)) {
    throw new RangeError(`illegal plan id "${planId}" (expect USER-BRANCH-YYYYMMDD-HHMMSS)`);
  }
  return `${projectDir(slug)}/${planId}`;
}
