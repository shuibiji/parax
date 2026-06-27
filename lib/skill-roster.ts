/**
 * @fileoverview 用户面可触发的 skill 清单(渲染全局路由块)+ 名册对账(reconcileSkillRoster)。
 */

/**
 * 用户面可直接触发的 skill(非前缀名;渲染进全局 `## Skill routing` 块)。
 * 其余 skill 是内部派发(plan-review/arch-review)、规则集(bdd/tdd)或 hook(careful/freeze),不在此。
 */
export const ROUTING_PHASES = [
  "plan",
  "autoplan",
  "scenarios",
  "implement",
  "review",
  "learn",
] as const;

/** skill 名册(roster)。reconcile 用它对账 routing 与磁盘上的 frontmatter。 */
export const SKILL_ROSTER = [
  // pipeline(主链:plan→autoplan→scenarios→implement→review)
  "plan",
  "autoplan",
  "plan-review",
  "arch-review",
  "scenarios",
  "implement",
  "review",
  // auxiliary
  "learn",
  "careful",
  "freeze",
  "unfreeze",
  "bdd",
  "tdd",
  "codegraph",
  "coding-standards",
] as const;

/**
 * 对账:routing 名册 vs 磁盘上的 skill 集是否一致。
 * @param diskSkills 磁盘上发现的 skill 名(来自 frontmatter)
 * @returns ok = 完全一致;missing = 名册有磁盘缺;extra = 磁盘有名册缺
 */
export function reconcileSkillRoster(diskSkills: string[]): {
  ok: boolean;
  missing: string[];
  extra: string[];
} {
  const roster = new Set<string>(SKILL_ROSTER);
  const disk = new Set(diskSkills);
  // roster 有、磁盘缺
  const missing = [...roster].filter((s) => !disk.has(s));
  // 磁盘有、roster 缺
  const extra = [...disk].filter((s) => !roster.has(s));
  return { ok: missing.length === 0 && extra.length === 0, missing, extra };
}
