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

// 需求号 = 需求夹名:{USER}-{TYPE}-{YYYYMMDD}-{HHMMSS}(plan Step 6 落盘那一刻出生,秒级防撞)。
// 严格闭集校验而非消毒:需求号来自 CLI 参数/夹名,格式不对就该拒,静默改写会让定位指错夹。
const REQUIREMENT_RE = /^[A-Za-z0-9_]+-(FEAT|CHANGE|REFACTOR)-\d{8}-\d{6}$/;

/** 是否合法需求号(supersedes 指针等处的格式校验也走这一个真相)。 */
export function isRequirementId(s: string): boolean {
  return REQUIREMENT_RE.test(s);
}

/** 某需求夹目录。需求号非法 → RangeError(调用方按参数错处理)。 */
export function requirementDir(slug: string, requirement: string): string {
  if (!REQUIREMENT_RE.test(requirement)) {
    throw new RangeError(`illegal requirement id "${requirement}" (expect USER-TYPE-YYYYMMDD-HHMMSS)`);
  }
  return `${projectDir(slug)}/${requirement}`;
}

/** 某需求夹的台账 tasks.jsonl(一需求一本,split 是唯一出生地)。 */
export function tasksPath(slug: string, requirement: string): string {
  return `${requirementDir(slug, requirement)}/tasks.jsonl`;
}
