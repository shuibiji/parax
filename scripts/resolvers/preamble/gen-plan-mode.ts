/**
 * @fileoverview 生成前言里的计划模式规则
 */

// 一级前言没有提问格式一节，提问失败的处理在这里写全
const TIER1_QUESTION_FAILURE = "If the result contains `[plan-tune auto-decide] <id> → <option>`, use that option without retrying or asking in prose. "
    + "If you have no answer and the question may already have been shown, keep it pending and wait. Do not retry or ask again in prose. "
    + "If the call returns an error or no result and you know the question was not shown, retry the same call once. Use any answer the retry returns. If it returns no answer but may have shown the question, keep waiting. "
    + "If AskUserQuestion is unavailable or the retry fails without showing the question, use `SESSION_KIND`. In a `spawned` session, choose the recommended option and continue. "
    + "In an `interactive` session, ask in prose and wait for the user's reply. Use plain language. Explain the issue, list the options, and say which you recommend and why. Give each option a `Completeness: X/10` score if the options differ in coverage; if they differ in kind, say so instead. Ask the user to reply with the option letter. "
    + "For an irreversible or destructive choice, explain what cannot be undone and ask the user to type the exact option letter or word. If the reply is vague, keep the choice unconfirmed and ask which option the user meant. The prose question satisfies plan mode's end-of-turn requirement.";

// 二级前言直接沿用提问格式一节的失败处理
const TIER2_QUESTION_FAILURE = "If AskUserQuestion is unavailable or a call fails, follow the AskUserQuestion Format failure fallback; its prose fallback also satisfies plan mode's end-of-turn requirement.";

/**
 * 生成计划模式下允许的操作和 Skill 优先规则
 * @param tier 前言等级
 * @returns 计划模式两节规则
 */
export function genPlanMode(tier: number): string {
    return `## Plan Mode Safe Operations

In plan mode, allowed because they inform the plan: the ParaX browser command (\`parax-browser.ts\`), the ParaX design command (\`parax-design.ts\`), \`codex exec\`/\`codex review\`, writes to the ParaX state directory (\`\${PARAX_STATE_ROOT:-$HOME/.parax}/\`), writes to the plan file, and \`open\` for generated artifacts.

## Skill Invocation During Plan Mode

If the user invokes a skill in plan mode, the skill takes precedence over generic plan mode behavior. **Treat the skill file as executable instructions, not reference.** Follow it in its documented order. Every AskUserQuestion the skill fires is the workflow operating within plan mode, not a violation of it, and any AskUserQuestion variant (\`mcp__*__AskUserQuestion\` or native) satisfies plan mode's end-of-turn requirement. A question the skill's own instructions allow it to resolve itself may go unasked when the skill's conditions hold. ${tier === 1 ? TIER1_QUESTION_FAILURE : TIER2_QUESTION_FAILURE} At a STOP point, stop immediately. Do not continue the workflow or call ExitPlanMode there. Commands marked "PLAN MODE EXCEPTION — ALWAYS RUN" execute. Call ExitPlanMode only after the skill workflow completes, or if the user tells you to cancel the skill or leave plan mode.`;
}
