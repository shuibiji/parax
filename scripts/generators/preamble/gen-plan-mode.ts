/**
 * @fileoverview 开场白的一段:在计划模式里,这个 skill 该怎么跑。
 *
 * 计划模式本来是"只许看不许动"。但用户在计划模式里点名要跑某个 skill 时,
 * 模型常常犯迷糊:是该老老实实按 skill 一步步走,还是怕违反计划模式而不敢动?
 * 这段就是把话说死——skill 说了算,照着一步步执行。
 *
 * 说清四件事:
 * 1. 哪些动作在计划模式里是放行的(读文件、跑命令、写 ~/.parax/、写计划文件)——
 *    它们都是为了把计划想清楚,不算"动手改代码"。
 * 2. skill 优先于计划模式的默认行为:把 skill 文件当成要执行的指令,不是参考资料。
 * 3. 计划模式要求每个回合以提问收尾,而 AskUserQuestion 就满足这个要求——
 *    所以 skill 的第一次提问是"进入计划模式",不是"违反计划模式"。
 * 4. 遇到 STOP 就地停住,别自作主张往下跑,也别顺手退出计划模式。
 *
 * 消费方:所有 skill 都带(开场白第一层),排在开场白最前面——
 * 后面的段落都默认这条规矩已经立好了。
 */
export function genPlanMode(): string {
  return `## Plan Mode Safe Operations

In plan mode, allowed because they inform the plan: Bash, Read, \`codex exec\`/\`codex review\`, writes to \`~/.parax/\`, writes to the plan file, and \`open\` for generated artifacts.

## Skill Invocation During Plan Mode

If the user invokes a skill in plan mode, the skill takes precedence over generic plan mode behavior. **Treat the skill file as executable instructions, not reference.** Follow it step by step starting from Step 0; the first AskUserQuestion is the workflow entering plan mode, not a violation of it. AskUserQuestion (any variant — \`mcp__*__AskUserQuestion\` or native; see "AskUserQuestion Format → Tool resolution") satisfies plan mode's end-of-turn requirement. If AskUserQuestion is unavailable or a call fails, follow the AskUserQuestion Format failure fallback: \`headless\` → BLOCKED; \`interactive\` → the prose fallback (also satisfies end-of-turn). At a STOP point, stop immediately. Do not continue the workflow or call ExitPlanMode there. Commands marked "PLAN MODE EXCEPTION — ALWAYS RUN" execute. Call ExitPlanMode only after the skill workflow completes, or if the user tells you to cancel the skill or leave plan mode.`;
}
