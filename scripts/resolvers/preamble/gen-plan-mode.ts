/**
 * @fileoverview 告诉模型:计划模式下被叫起来的 skill,照样一步步执行。
 *
 * 计划模式默认"只许看不许动",skill 却要一步步干活——两套规矩会撞。这段把
 * 优先级定死:skill 说了算,skill 文件是要执行的指令,不是参考资料。另外说清
 * 哪些动作照样放行(读文件、跑命令、写 ~/.parax/、写计划文件)、skill 的第一次
 * 提问算"进入计划模式"而不是违规、遇到 STOP 就地停住别顺手退出。排在开场白
 * 最前面,后面的段落都默认这条已经立好。
 *
 * 消费方(带开场白的 13 个 skill,全都有；测试从模板自动对账):
 * - plan
 * - plan-review
 * - plan-eng-review
 * - plan-case
 * - autoplan
 * - implement
 * - review
 * - codex
 * - codegraph
 * - learn
 * - plan-tune
 * - parax-upgrade
 * - ship
 * 不带开场白、因而没有这段的:bdd、tdd、checklists、careful、freeze、unfreeze。
 */
export function genPlanMode(): string {
  return `## Plan Mode Safe Operations

In plan mode, allowed because they inform the plan: Bash, Read, \`codex exec\`/\`codex review\`, writes to \`~/.parax/\`, writes to the plan file, and \`open\` for generated artifacts.

## Skill Invocation During Plan Mode

If the user invokes a skill in plan mode, the skill takes precedence over generic plan mode behavior. **Treat the skill file as executable instructions, not reference.** Follow it step by step starting from Step 0; the first AskUserQuestion is the workflow entering plan mode, not a violation of it. AskUserQuestion (any variant — \`mcp__*__AskUserQuestion\` or native; see "AskUserQuestion Format → Tool resolution") satisfies plan mode's end-of-turn requirement. If AskUserQuestion is unavailable or a call fails, follow the AskUserQuestion Format failure fallback: \`headless\` → BLOCKED; \`interactive\` → the prose fallback (also satisfies end-of-turn). At a STOP point, stop immediately. Do not continue the workflow or call ExitPlanMode there. Commands marked "PLAN MODE EXCEPTION — ALWAYS RUN" execute. Call ExitPlanMode only after the skill workflow completes, or if the user tells you to cancel the skill or leave plan mode.`;
}
