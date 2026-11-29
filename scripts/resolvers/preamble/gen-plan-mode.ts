/**
 * @fileoverview 生成前言里的计划模式规则
 */

/**
 * 生成计划模式下允许的操作和 Skill 优先规则
 * @param tier 前言等级
 * @returns 计划模式两节规则
 */
export function genPlanMode(tier: number): string {
    const questions = tier === 1
        ? "Without a shared question format, ask in chat and wait for the user's reply."
        : "For questions, follow AskUserQuestion Format.";
    return `## Plan Mode Safe Operations

In plan mode, allowed because they inform the plan: the ParaX browser command (\`parax-browser.ts\`), the ParaX design command (\`parax-design.ts\`), \`codex exec\`/\`codex review\`, writes to the ParaX state directory (\`\${PARAX_STATE_ROOT:-$HOME/.parax}/\`), writes to the plan file, and \`open\` for generated artifacts.

## Skill Invocation During Plan Mode

If the user invokes a skill in plan mode, the skill takes precedence over generic plan mode behavior. **Treat the skill file as executable instructions, not reference.** Follow it in its documented order. A question from the skill ends the turn. A question the skill's own instructions allow it to resolve itself may go unasked when the skill's conditions hold. ${questions}

At a STOP point, stop immediately. Do not continue the workflow or call ExitPlanMode there. Commands marked "PLAN MODE EXCEPTION — ALWAYS RUN" execute. Call ExitPlanMode only after the skill workflow completes, or if the user tells you to cancel the skill or leave plan mode.`;
}
