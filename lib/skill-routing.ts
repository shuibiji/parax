// routing.ts — 用户面可触发的 skill 清单(渲染全局路由块)+ 名册对账(reconcileRouting)。

/**
 * 用户面可直接触发的 skill(非前缀名;渲染进全局 `## Skill routing` 块)。
 * 其余 skill 是内部派发(plan-review/tech-review)、规则集(bdd/tdd)或 hook(careful/freeze),不在此。
 */
export const ROUTING_PHASES = [
  "plan", "autoplan", "split", "case-review", "implement", "review", "reflect", "health", "learn",
] as const;

/** skill 名册(roster)。reconcile 用它对账 routing 与磁盘上的 frontmatter。 */
export const SKILL_ROSTER = [
  // pipeline(主链:plan→autoplan→split→case-review→implement→review)
  "plan", "autoplan", "split", "plan-review", "tech-review", "case-review", "implement", "review", "reflect",
  // auxiliary
  "learn", "health", "careful", "freeze", "unfreeze", "bdd", "tdd", "codex", "codegraph",
] as const;

/**
 * 对账:routing 名册 vs 磁盘上的 skill 集是否一致。
 * @param diskSkills 磁盘上发现的 skill 名(来自 frontmatter)
 * @returns ok = 完全一致;missing = 名册有磁盘缺;extra = 磁盘有名册缺
 */
export function reconcileRouting(diskSkills: string[]): { ok: boolean; missing: string[]; extra: string[] } {
  const roster = new Set<string>(SKILL_ROSTER);
  const disk = new Set(diskSkills);
  const missing = [...roster].filter((s) => !disk.has(s)); // roster 有、磁盘缺
  const extra = [...disk].filter((s) => !roster.has(s)); // 磁盘有、roster 缺
  return { ok: missing.length === 0 && extra.length === 0, missing, extra };
}

/** 渲染全局 `## Skill routing` 块。插件命名空间:invoke /strictest-father:<skill>(非裸名)。 */
export function routingBlock(): string {
  const lines = [
    "## Skill routing",
    "",
    "When the user's intent matches a phase below, invoke the matching strictest-father skill.",
    "",
    "Routing rules:",
    ...ROUTING_PHASES.map((skill) => `- ${skill} → invoke /strictest-father:${skill}`),
  ];
  return lines.join("\n");
}
