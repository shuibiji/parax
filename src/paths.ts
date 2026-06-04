// paths.ts — 运行期数据路径(SC-5)。config 全局,profile/timeline/learnings/design-docs 每项目。
// 返回规范形式(以 ~/.strictest-father 为根);真实 fs 使用时由 store.ts(I1)展开 ~。

/** 规范数据根(SC-5)。波浪号形式;I/O 边界负责展开为 $HOME。 */
export const DATA_ROOT = "~/.strictest-father";

/** 全局配置路径(不在 projects/ 下)。 */
export function configPath(): string {
  return `${DATA_ROOT}/config.json`;
}

/** 某项目目录。 */
export function projectDir(slug: string): string {
  return `${DATA_ROOT}/projects/${slug}`;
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
