// routing.ts — 流水线 phase→skill 名映射 + 全局路由块(SC-6/SC-12)。
// routing.ts 拥有 phase→skill 名映射(SC-6);frontmatter 只管 discovery。
// 回退边(review→implement / review→autoplan / autoplan 重跑 / case-review SC回退)+ 前向 DAG 见 SC-15。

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

/** phase → skill 名(SC-6)。 */
export function phaseToSkill(phase: string): string | undefined {
  return PHASE_SKILL[phase];
}

/** 15 个 skill 名册(roster)。reconcile 用它对账 routing 与 on-disk frontmatter(SC-6)。 */
export const SKILL_ROSTER = [
  // 8 pipeline
  "plan", "autoplan", "plan-review", "tech-review", "case-review", "implement", "review", "reflect",
  // 7 auxiliary
  "learn", "careful", "freeze", "unfreeze", "bdd", "tdd", "codex",
] as const;

/** 前向流水线边 + 门禁谓词 + code 条件(SC-15)。 */
export interface PipelineEdge {
  from: string;
  to: string;
  gate: string;
  when: "always" | "code" | "noncode";
}
export const PIPELINE: PipelineEdge[] = [
  { from: "plan", to: "autoplan", gate: "design-doc-exists", when: "always" },
  { from: "autoplan", to: "implement", gate: "implement", when: "code" },
  { from: "autoplan", to: "reflect", gate: "reflect", when: "noncode" },
  { from: "implement", to: "review", gate: "review", when: "always" },
  { from: "review", to: "reflect", gate: "reflect", when: "always" },
];

/** autoplan 派发图(plan-review 恒;tech-review/case-review 仅 code)。 */
export const DISPATCH: Record<string, { skill: string; when: "always" | "code" }[]> = {
  autoplan: [
    { skill: "plan-review", when: "always" },
    { skill: "tech-review", when: "code" },
    { skill: "case-review", when: "code" },
  ],
};

/** 有界回退边(SC-15):每条都有硬上限 + 用户出口,无无限环。 */
export const BACKWARD_EDGES = [
  { from: "review", to: "implement", reason: "review-fix tasks (bounded ≤3)" },
  { from: "review", to: "autoplan", reason: "option C: change SC/scope (backbone)" },
];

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
