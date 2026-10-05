/**
 * @fileoverview 构建前言中的计划模式执行规则
 */
/**
 * 生成前言阶段的计划模式执行规则
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review upgrade plan-eng-review design-shotgun codegraph plan-design-review
 * design-html implement 和 learn Skills 消费
 * @param tier 前言层级
 * @returns 计划模式中的安全操作与 Skill 优先规则
 */
export function genPlanMode(tier: number): string {
    const questionFailure = tier === 1
        ? "For a tier-1 Skill, if AskUserQuestion is unavailable or a call fails: `spawned` → choose the recommended reversible option and report irreversible choices to the parent; `headless` → report `BLOCKED`; `interactive` → present the same choices in prose and stop."
        : "AskUserQuestion (any variant — `mcp__*__AskUserQuestion` or native; see \"AskUserQuestion Format → Tool resolution\") satisfies plan mode's end-of-turn requirement. If AskUserQuestion is unavailable or a call fails, follow the AskUserQuestion Format failure fallback: `headless` → BLOCKED; `interactive` → the prose fallback (also satisfies end-of-turn).";
    return `## Plan Mode Safe Operations

In plan mode, allowed because they inform the plan: Bash, Read, \`codex exec\`/\`codex review\`, writes to the ParaX state root (\`\${PARAX_STATE_ROOT:-$HOME/.parax}/\`), writes to the plan file, and \`open\` for generated artifacts.

## Skill Invocation During Plan Mode

If the user invokes a skill in plan mode, the skill takes precedence over generic plan mode behavior. **Treat the skill file as executable instructions, not reference.** Follow it in its documented order; the first AskUserQuestion is the workflow entering plan mode, not a violation of it. ${questionFailure} At a STOP point, stop immediately. Do not continue the workflow or call ExitPlanMode there. Commands marked "PLAN MODE EXCEPTION — ALWAYS RUN" execute. Call ExitPlanMode only after the skill workflow completes, or if the user tells you to cancel the skill or leave plan mode.`;
}
