/**
 * @fileoverview 生成前言里的计划模式规则
 */

// 一级前言没有提问格式一节，提问失败的处理在这里写全
const TIER1_QUESTION_FAILURE = "If AskUserQuestion is unavailable or a call fails: a result containing `[plan-tune auto-decide] <id> → <option>` is not a failure, so continue with that option without retrying or switching to prose. If the question may already have been shown, keep it pending and wait; do not retry and do not send a prose question. If the tool exists, the call errored, and the question was confirmed not shown, retry the same call once; use the answer if one comes back, and keep waiting if the question may have been shown. If the tool is absent, or the retry also fails without showing the question, branch on `SESSION_KIND`: `spawned` → choose the recommended option; `interactive` → send the question as prose with the same content as the AskUserQuestion prose fallback: a plain-language explanation of the issue, the recommendation and why, a `Completeness: X/10` score on each choice when the choices differ in coverage (or the note that they differ in kind, not coverage), and how to reply with a choice; an irreversible or destructive confirmation needs an explicit typed reply. Then stop; the prose question also satisfies plan mode's end-of-turn requirement.";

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
