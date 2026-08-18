/**
 * @fileoverview 第一次在某个项目里跑时,提议往它的 CLAUDE.md 写一段路由规则。
 *
 * 路由规则就是几行对照表:用户说"做个计划"就去调 /parax-plan,说"评审"就调
 * /parax-review。写进项目的 CLAUDE.md 之后,以后用户不用记 skill 名字,说人话
 * 就能被路由到对应的 skill。
 *
 * 已经写过了、或者用户拒绝过 → 整段静默跳过,不啰嗦。无人值守的会话也跳过。
 *
 * 拒绝是记在**全局**配置里的(不是按项目记):拒一次,所有项目都不再问。
 * 想恢复询问就把那个配置键设回 false。
 *
 * 消费方(带交互协议的 10 个 skill):
 * - plan
 * - plan-review
 * - plan-eng-review
 * - plan-case
 * - autoplan
 * - implement
 * - review
 * - codex
 * - codegraph
 * - plan-tune
 *
 * @param binDir bin/ 目录的路径前缀,用来拼写配置的命令
 */
/**
 * 每行左边是用户意图,右边是实际安装的 parax-* skill 名。左边不写 skill 名,
 * 这样用户不必先记住命令,也不会被宿主的同名能力截走。
 */
const ROUTING_RULES: readonly (readonly [intent: string, skill: string])[] = [
    ["New requirement / break down a feature", "plan"],
    ["Review a plan / full plan-review pipeline", "autoplan"],
    ["Acceptance cases / BDD scenarios for a plan", "plan-case"],
    ["Write the code / build it", "implement"],
    ["Code review / check my diff", "review"],
    ["Ship / deploy / open a PR", "ship"],
    ["Search or prune what past sessions recorded", "learn"],
];

export function genRoutingInjection(_tier: number, binDir: string): string {
    const routingRules = ROUTING_RULES.map(
        ([intent, skill]) => `- ${intent} → invoke /parax-${skill}`,
    ).join("\n");
    return `## Routing Setup

If \`SESSION_KIND\` is \`spawned\` or \`headless\`, skip this section silently.

If \`HAS_ROUTING\` is \`no\` AND \`ROUTING_DECLINED\` is \`false\`:
Check if a CLAUDE.md file exists in the project root. If it does not exist, create it.

Use AskUserQuestion:

> parax works best when your project's CLAUDE.md includes skill routing rules.

Options:
- A) Add routing rules to CLAUDE.md (recommended)
- B) No thanks, I'll invoke skills manually

If A: Append this section to the end of CLAUDE.md:

\`\`\`markdown
## Skill routing

When the user's request matches an available skill, ALWAYS invoke the exact named parax skill using the Skill tool as your FIRST action. Do NOT answer directly, do NOT use other tools first, and do NOT substitute a similarly named built-in skill.

Key routing rules:
${routingRules}
\`\`\`

Then commit the change: \`git add CLAUDE.md && git commit -m "chore: add parax skill routing rules to CLAUDE.md"\`

If B: run \`bun ${binDir}parax-config.ts set routing_declined true\` and say they can re-enable with \`bun ${binDir}parax-config.ts set routing_declined false\`.

This only happens once. Skip if \`HAS_ROUTING\` is \`yes\` or \`ROUTING_DECLINED\` is \`true\`.`;
}
