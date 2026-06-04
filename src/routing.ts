// routing.ts — 流水线 phase→skill 名映射 + 全局路由块(SC-6/SC-12)。
// routing.ts 拥有 phase→skill 名映射(SC-6);frontmatter 只管 discovery。
// 回退边(review→execute / review→autoplan / autoplan 重跑 / case-review SC回退)+ 前向 DAG 见 SC-15。

/** 用户面 7 阶段 → 非前缀 skill 名(SC-12)。phase "case" 对应 skill "case-review"。 */
export const PHASE_SKILL: Record<string, string> = {
  plan: "plan",
  autoplan: "autoplan",
  case: "case-review", // 改名:phase 名 case → skill case-review
  execute: "execute",
  review: "review",
  reflect: "reflect",
  learn: "learn",
};

/** phase → skill 名(SC-6)。 */
export function phaseToSkill(phase: string): string | undefined {
  return PHASE_SKILL[phase];
}

/** 渲染全局 `## Skill routing` 块(SC-12),列 case-review 而非裸 case。 */
export function routingBlock(): string {
  const lines = [
    "## Skill routing",
    "",
    "Routing rules:",
    ...Object.entries(PHASE_SKILL).map(([phase, skill]) => `- ${phase} → invoke /${skill}`),
  ];
  return lines.join("\n");
}
