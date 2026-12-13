/**
 * @fileoverview 生成前言里的计划模式规则
 */

/**
 * 为公共前言生成计划模式下的操作、提问和退出规则
 * @param tier 前言等级
 * @param hostName 目标宿主名称
 * @returns 计划模式两节规则
 */
export function genPlanMode(tier: number, hostName = "claude"): string {
    const questions = tier === 1
        ? "In an interactive session, ask in chat and wait for the user's reply. In a spawned session, do not send a chat question. Take the recommended option only within the authority the user gave you. Leave any decision that needs the user's own approval pending."
        : "For questions, follow AskUserQuestion Format.";
    const commands = hostName === "codex"
        ? "`parax-browser.ts`, `parax-design.ts` or `parax-agent.ts`"
        : hostName === "agy"
        ? "`parax-browser.ts`, `parax-design.ts`, `parax-agent.ts`, `parax-codex.ts` or `codex review`"
        : "`parax-browser.ts`, `parax-design.ts`, `parax-codex.ts` or `codex review`";
    const routing = hostName === "agy"
        ? "Leave plugin rules and global instructions unchanged."
        : "Only Routing Setup may update the host's global routing instructions file, and only with the user's explicit consent.";
    const exit = hostName === "codex" || hostName === "agy" ? "End plan mode according to this host's rules" : "Call ExitPlanMode";
    return `## Plan Mode Safe Operations

In plan mode, use the following operations only when the current skill calls for them and the user has authorized the work. You may run ${commands}, and view or open generated artifacts as the skill directs.

You may write to the ParaX state directory (\`\${PARAX_STATE_ROOT:-$HOME/.parax}/\`), the host's own plan file, or temporary files the skill specifies outside the project repository. ${routing} Do not write anywhere else. The formal ParaX Plan belongs in \`projects/<slug>/\` under the state directory. Do not modify files in the project repository.

## Skill Invocation During Plan Mode

When the user invokes a skill in plan mode, follow the skill's instructions in their documented order. A question from the skill ends the turn. If the skill explicitly allows you to settle a question yourself, do so only when its stated conditions hold.

${questions}

At a STOP point, stop immediately and leave plan mode active. Run commands marked "PLAN MODE EXCEPTION — ALWAYS RUN" as directed. ${exit} only after you complete the steps and checks the skill requires before exit and obtain the required approvals, or when the user asks to cancel the skill or leave plan mode.`;
}
