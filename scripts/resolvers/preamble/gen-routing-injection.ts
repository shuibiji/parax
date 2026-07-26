/**
 * @fileoverview 第一次在某个项目里跑时,提议往它的 CLAUDE.md 写一段路由规则。
 *
 * 路由规则就是几行对照表:用户说"做个计划"就去调 /parax:plan,说"评审"就调
 * /parax:review。写进项目的 CLAUDE.md 之后,以后用户不用记 skill 名字,说人话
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
 * 每行左边是**用户会说的话**,右边才是 skill。左边写 skill 名等于要求用户先知道
 * 名字,而路由的意义正是不必知道;更糟的是名字本身可能被宿主的同名能力截走——
 * 实测 `learn → invoke /parax:learn` 时,"查一下我们学到了什么"六次里只命中一次,
 * 其余都被宿主自带的记忆功能接走了。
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
        ([intent, skill]) => `- ${intent} → invoke /parax:${skill}`,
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

When the user's request matches an available skill, invoke it via the Skill tool. When in doubt, invoke the skill.

Key routing rules:
${routingRules}
\`\`\`

Then commit the change: \`git add CLAUDE.md && git commit -m "chore: add parax skill routing rules to CLAUDE.md"\`

If B: run \`bun ${binDir}parax-config.ts set routing_declined true\` and say they can re-enable with \`bun ${binDir}parax-config.ts set routing_declined false\`.

This only happens once. Skip if \`HAS_ROUTING\` is \`yes\` or \`ROUTING_DECLINED\` is \`true\`.`;
}
