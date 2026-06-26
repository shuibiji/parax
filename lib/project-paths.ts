/**
 * @fileoverview SF 数据布局的公共地基:数据根 + 项目目录 + 计划号校验 + 计划夹路径。
 * 这是所有项目级/计划级路径的共同根(各业务的散文件路径建在 projectDir 上,住各自业务文件)。
 * 返回规范形式(以 ~/.strictest-father 为根);真实 fs 使用时由 file-io.ts 展开 ~。
 */

/** 规范数据根。波浪号形式;I/O 边界负责展开为 $HOME。 */
export const DATA_ROOT = "~/.strictest-father";

/** 计划号格式:USER-BRANCH-YYYYMMDD-HHMMSS。BRANCH 为 lowercase-kebab。 */
const PLAN_ID_RE = /^[a-z0-9_]+-[a-z0-9]([a-z0-9-]*[a-z0-9])?-\d{8}-\d{6}$/;

/** 某项目目录。slug 先 sanitize:剔除非安全字符 + 去首尾点/横线,防 `../`、`.`、`...` 逃到 projects 根。 */
export function projectDir(slug: string): string {
  const cleaned = slug
    .replace(/[^a-zA-Z0-9._-]/g, "-") // 非安全字符 → -
    .replace(/\.\./g, "--")           // 连续点 → --
    .replace(/^[-.]+|[-.]+$/g, "");    // 去首尾点/横线(纯点号 → 空)
  const safe = cleaned.length ? cleaned : "unknown";
  return `${DATA_ROOT}/projects/${safe}`;
}

/** 是否合法计划号(夹名/CLI 参数格式校验都走这一个真相)。 */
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

/**
 * git 分支名 → 计划号 BRANCH 段可用的小写 kebab。发号与按分支定位两侧同用此函数,
 * 保证 `feature/Auth` 写入是 `feature-auth`、定位也按 `feature-auth` 比对,两侧一致可比。
 * @param raw `git branch --show-current` 的原始输出
 * @returns 小写 kebab(只含 [a-z0-9-],不以 - 起止);空/全非安全 → "unknown"
 */
export function sanitizeBranch(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.length ? cleaned : "unknown";
}

/**
 * 从计划号 USER-BRANCH-YYYYMMDD-HHMMSS 取 BRANCH 段。
 * @returns BRANCH 段;计划号非法 → null。
 */
export function planBranch(planId: string): string | null {
  if (!isPlanId(planId)) {
    return null;
  }
  // 末尾 -YYYYMMDD-HHMMSS 共 16 字符;USER 段不含连字符,故首个 - 即 USER 与 BRANCH 的分隔。
  const withoutDate = planId.slice(0, -16);
  const firstDash = withoutDate.indexOf("-");
  return firstDash === -1 ? null : withoutDate.slice(firstDash + 1);
}

/** 从 plan-dir 路径末段取计划号。只切末段,不校验格式(格式判定交给 isPlanId)。 */
export function planIdFromDir(dirPath: string): string {
  const trimmed = dirPath.replace(/\/+$/, "");
  const last = trimmed.lastIndexOf("/");
  return last === -1 ? trimmed : trimmed.slice(last + 1);
}

/** 校验 plan-dir 为非空绝对路径(/ 或 ~ 开头),否则 throw。
 *  写操作前必挡:空路径会把数据写到错位置。 */
export function assertAbsolutePlanDir(dirPath: string): void {
  if (!dirPath || dirPath.trim().length === 0) {
    throw new Error("plan-dir is required (empty path would write to the wrong location)");
  }
  if (!dirPath.startsWith("/") && !dirPath.startsWith("~")) {
    throw new Error(`plan-dir "${dirPath}" is not an absolute path (must start with / or ~)`);
  }
}
