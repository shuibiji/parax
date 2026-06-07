// routing.ts — phase→skill 名映射(routingBlock 渲染全局路由块)+ 名册对账(reconcileRouting)。
// routing.ts 拥有 phase→skill 名映射(SC-6);frontmatter 只管 discovery。

/** 用户面 7 阶段 → 非前缀 skill 名(SC-12)。phase "case" 对应 skill "case-review"。 */
export const PHASE_SKILL: Record<string, string> = {
  plan: "plan",
  autoplan: "autoplan",
  case: "case-review", // 改名:phase 名 case → skill case-review
  implement: "implement",
  review: "review",
  reflect: "reflect",
  learn: "learn",
};

/** 15 个 skill 名册(roster)。reconcile 用它对账 routing 与 on-disk frontmatter(SC-6)。 */
export const SKILL_ROSTER = [
  // 8 pipeline
  "plan", "autoplan", "plan-review", "tech-review", "case-review", "implement", "review", "reflect",
  // 7 auxiliary
  "learn", "careful", "freeze", "unfreeze", "bdd", "tdd", "codex",
] as const;

/** SC-6 对账:routing 名册 vs on-disk frontmatter skill 集是否一致。 */
export function reconcileRouting(diskSkills: string[]): { ok: boolean; missing: string[]; extra: string[] } {
  const roster = new Set<string>(SKILL_ROSTER);
  const disk = new Set(diskSkills);
  const missing = [...roster].filter((s) => !disk.has(s)); // roster 有、磁盘缺
  const extra = [...disk].filter((s) => !roster.has(s)); // 磁盘有、roster 缺
  return { ok: missing.length === 0 && extra.length === 0, missing, extra };
}

/** 渲染全局 `## Skill routing` 块(SC-12)。插件命名空间:invoke /strictest-father:<skill>(非裸名)。 */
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
