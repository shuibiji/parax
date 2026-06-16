/**
 * @fileoverview 项目级数据路径(数据根 + 项目目录 + 项目级散文件)。
 * 需求级路径(需求夹/台账)住 lib/requirement.ts——按领域对象分家,这里只管项目这一层。
 * 返回规范形式(以 ~/.strictest-father 为根);真实 fs 使用时由 store.ts 展开 ~。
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

/** 每项目 learnings.jsonl(项目级唯一散文件)。 */
export function learningsPath(slug: string): string {
  return `${projectDir(slug)}/learnings.jsonl`;
}

/** 每项目 manifest.jsonl:需求状态登记簿(append-only,各需求走到哪一步)。 */
export function manifestPath(slug: string): string {
  return `${projectDir(slug)}/manifest.jsonl`;
}

/** 全局用户偏好(一份,所有项目通用)。 */
export function configPath(): string {
  return `${DATA_ROOT}/config.json`;
}
