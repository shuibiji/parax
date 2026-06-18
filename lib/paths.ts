/**
 * @fileoverview SF 数据布局的公共地基:数据根 + 项目目录。
 * 这是所有项目级/需求级路径的共同根(各业务的散文件路径建在 projectDir 上,住各自业务文件)。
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
