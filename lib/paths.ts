// paths.ts — 运行期数据路径(仅每项目 stores)。
// profile/timeline/learnings/design-docs 均在 projects/{slug}/ 下。全局 config 已删(无运行时消费方)。
// 返回规范形式(以 ~/.strictest-father 为根);真实 fs 使用时由 store.ts(I1)展开 ~。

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

/** 每项目 profile.jsonl。 */
export function profilePath(slug: string): string {
  return `${projectDir(slug)}/profile.jsonl`;
}

/** 每项目 timeline.jsonl。 */
export function timelinePath(slug: string): string {
  return `${projectDir(slug)}/timeline.jsonl`;
}

/** 每项目 learnings.jsonl。 */
export function learningsPath(slug: string): string {
  return `${projectDir(slug)}/learnings.jsonl`;
}

/** 每项目 plan-tasks.jsonl(总台账:关联 + 进度 + 拆分)。 */
export function planTasksPath(slug: string): string {
  return `${projectDir(slug)}/plan-tasks.jsonl`;
}
