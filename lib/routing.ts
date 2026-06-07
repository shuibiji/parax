// routing.ts — phase→skill 名映射(routingBlock 渲染全局路由块)+ 名册对账(reconcileRouting)。
// routing.ts 拥有 phase→skill 名映射;frontmatter 只管 discovery。

/** 用户面 7 阶段 → 非前缀 skill 名。phase "case" 对应 skill "case-review"。 */
export const PHASE_SKILL: Record<string, string> = {
  plan: "plan",
  autoplan: "autoplan",
  case: "case-review", // 改名:phase 名 case → skill case-review
  implement: "implement",
  review: "review",
  reflect: "reflect",
  learn: "learn",
};

/** 15 个 skill 名册(roster)。reconcile 用它对账 routing 与磁盘上的 frontmatter。 */
export const SKILL_ROSTER = [
  // 8 pipeline
  "plan", "autoplan", "plan-review", "tech-review", "case-review", "implement", "review", "reflect",
  // 7 auxiliary
  "learn", "careful", "freeze", "unfreeze", "bdd", "tdd", "codex",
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
    ...Object.entries(PHASE_SKILL).map(([phase, skill]) => `- ${phase} → invoke /strictest-father:${skill}`),
  ];
  return lines.join("\n");
}
