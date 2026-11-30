/**
 * @fileoverview 生成前言里的计划模式规则
 */

/**
 * 生成计划模式下允许的操作和 Skill 优先规则
 * @param tier 前言等级
 * @param hostName 目标宿主名称
 * @returns 计划模式两节规则
 */
export function genPlanMode(tier: number, hostName = "claude"): string {
    const questions = tier === 1
        ? "In an interactive session, ask in chat and wait for the user's reply. In a spawned session, do not send a chat question. Take the recommended option only within the authority the user gave you. Leave any decision that needs the user's own approval pending."
        : "For questions, follow AskUserQuestion Format.";
    const exit = hostName === "codex"
        ? "At a STOP point, stop immediately and leave plan mode active. Run commands marked \"PLAN MODE EXCEPTION — ALWAYS RUN\" as directed. Once the skill workflow is complete, including its required checks and approvals, follow this host's rules for ending plan mode. Follow those rules as well if the user asks to cancel the skill or leave plan mode."
        : "At a STOP point, stop immediately and leave plan mode active. Run commands marked \"PLAN MODE EXCEPTION — ALWAYS RUN\" as directed. Call ExitPlanMode only after the skill workflow is complete, including its required checks and approvals, or when the user asks to cancel the skill or leave plan mode.";
    return `## Plan Mode Safe Operations

In plan mode, use the following operations when the current skill calls for them and the user has authorized the work: the ParaX browser command (\`parax-browser.ts\`), the ParaX design command (\`parax-design.ts\`), \`codex exec\` or \`codex review\`, writes to the ParaX state directory (\`\${PARAX_STATE_ROOT:-$HOME/.parax}/\`), writes to the plan file, and \`open\` for generated artifacts. The Plan file is the only project file you may edit in plan mode.

## Skill Invocation During Plan Mode

When the user invokes a skill in plan mode, follow the skill's instructions in their documented order. A question from the skill ends the turn. If the skill explicitly allows you to settle a question yourself, do so only when its stated conditions hold.

${questions}

${exit}`;
}
