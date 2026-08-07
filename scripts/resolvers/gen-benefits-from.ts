/**
 * @fileoverview 前置产物提议段(注入文本)。
 *
 * autoplan / plan-review / plan-eng-review / plan-case 四个 skill 的
 * 工作对象就是本分支的 plan.md——审的是这份计划,或给它写验收用例;
 * 没有计划,它们就没活可干。用户忘了先跑 /plan 就唤它们时,这段文字
 * 不让 skill 冷冰冰报错退出,而是给一个台阶。
 *
 * 台阶的流程:
 * 1. 上文的计划定位段找不到计划时(那边的"0 行"分支写明跳来本段),
 *    弹窗给两个选择:A)就地照 plan/SKILL.md 跑一遍 /plan,产出计划后
 *    回到定位检查,接着干原来的活;B)先停,用户自己建好计划再来。
 * 2. 选 B(拒绝提议)→ 干净退出;同一会话不再第二次提议,之后再遇到
 *    没计划就直接停。选 A 后用户中途放弃(没产出计划)→ 也停下,
 *    没有计划它们就没活可干。
 * 3. spawned 会话选 B,并显式声明压过 preamble 的提问失败兜底——那条兜底
 *    只在提问工具不可用/调用失败时才生效,一旦生效会自动选推荐项(这里是 A),
 *    等于把没人看着的子会话推进 /plan 的交互提问。headless 照 preamble 的
 *    BLOCKED 规则停下,但最终响应仍要正面告诉用户先跑 /plan 再回来。
 *
 * 消费方(模板写 {{BENEFITS_FROM}},构建时替换成本函数返回的提议段):
 * - autoplan / plan-review / plan-eng-review / plan-case — 都排在定位段
 *   之后;autoplan 内联跑两个子评审时,会让它们跳过各自的这一段
 *   (计划 autoplan 已经定位过,不必再提议)
 * - implement / review — 不带:implement 没计划时有自己的分叉弹窗
 *   (停下,还是 standalone 直接建);review 没计划时由定位段打一行
 *   说明后按 standalone 审——都用不着这个提议
 *
 * token 名 BENEFITS_FROM 读作"本 skill 受益于哪个前置技能"——
 * 这段提议的正是去补跑那个前置(/plan)。
 */
export function genBenefitsFrom(): string {
    return `## Prerequisite Skill Offer

When the plan check above finds no plan for this branch, offer the
prerequisite skill instead of stopping cold.

Say to the user via AskUserQuestion:

> "No plan found for this branch. /plan produces a structured problem statement,
> premise challenge, and explored alternatives — it gives this skill much
> sharper input to work with. Takes about 10 minutes. The plan is per-requirement,
> not per-product — it captures the thinking behind this specific change."

Options:
- A) Run /plan now (recommended — we'll pick up the work right after)
- B) Stop for now — I'll create the plan myself and re-run this skill

Recommendation: A. Exception — this overrides the preamble's AskUserQuestion
failure fallback: when that fallback fires in a \`spawned\` session it would
auto-choose the recommended option (A), which walks an unattended child straight
into /plan's interactive questions. Choose B instead. \`headless\` follows the
preamble's BLOCKED rule and must end its final response with: "No plan on branch
<branch> — run /plan first, then re-run this skill."

If they choose A:

Say: "Running /plan inline. Once the plan is ready, I'll pick up the work
right where we left off."

Read \`\${CLAUDE_PLUGIN_ROOT}/skills/plan/SKILL.md\` and follow it inline to
produce the plan — skip plan's Preamble block (already in your context) and
its Next Steps section (that's /plan's hand-off to its own next stage; you're
only borrowing /plan here, so resume this skill's work instead).
When it completes, re-run the plan check above.

If a plan is now found, read it and continue this skill from the step after
the plan check above. If none was produced (the user may have cancelled),
stop — without a plan there is nothing for this skill to work on.

If they choose B: stop cleanly. "Run /plan when ready, then re-run this skill."
Do not re-offer later in the session — if the plan check finds no plan
again after a declined offer, stop with "No plan on branch <branch> — run /plan
first."`;
}
