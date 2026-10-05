/**
 * @fileoverview 构建 Ship 阶段的子任务派发协议
 */

import type {BuildContext} from ".";

// Claude 宿主使用的协议片段
const CLAUDE_FRAGMENTS: Record<string, string> = {
    "coverage-dispatch": `**Dispatch this step as a subagent** when the Agent tool supports foreground,
current-workspace execution using \`subagent_type: "general-purpose"\`. Do not use worktree or remote
isolation: generated tests and commits must land on the current business branch. If the Agent tool
schema requires isolation, same-workspace dispatch is unavailable; follow the inline fallback below.
When dispatch is available, the audit runs in a fresh context window and the parent sees only the
conclusion, not intermediate file reads.`,
    "coverage-collect": "",
    "completion-standalone": "do **not** call an Agent for Step 8",
    "completion-dispatch": `**Dispatch the pipeline audit as a subagent** when the Agent tool supports
foreground, current-workspace execution using \`subagent_type: "general-purpose"\`. Do not use
worktree or remote isolation: the audit must read the current business branch. If the Agent tool
schema requires isolation, same-workspace dispatch is unavailable; follow the inline fallback below.
When dispatch is available, the subagent reads the plan and referenced code in a fresh context and
the parent receives only the conclusion.`,
    "completion-collect": "",
};

// Codex 宿主使用的协议片段
const CODEX_FRAGMENTS: Record<string, string> = {
    "coverage-dispatch": `**Dispatch this step with \`spawn_agent\`.** Pass the complete prompt below as
\`message\` and set \`fork_context: false\` so the audit starts without the parent's prior
conclusions. Save the returned id as \`COVERAGE_AGENT_ID\`. The parent sees only the final
conclusion, not intermediate file reads.`,
    "coverage-collect": `**Collect the audit result before parent processing.** Call \`wait_agent\` with
\`targets: [COVERAGE_AGENT_ID]\` and \`timeout_ms: 300000\`. If the wait times out while the
task is still active, wait again instead of busy-polling. Use only the terminal output below.
A failed or cancelled task follows the fallback after Parent processing.

`,
    "completion-standalone": "do **not** call `spawn_agent` for Step 8",
    "completion-dispatch": `**Dispatch the pipeline audit with \`spawn_agent\`.** Pass the complete prompt
below as \`message\` and set \`fork_context: false\` so the audit starts without the parent's
prior conclusions. Save the returned id as \`PLAN_AUDIT_AGENT_ID\`. Do NOT run it inline —
the plan plus the files it names would crowd the parent context for the ten steps that follow.`,
    "completion-collect": `**Collect the audit result before parent processing.** Call \`wait_agent\` with
\`targets: [PLAN_AUDIT_AGENT_ID]\` and \`timeout_ms: 300000\`. If the wait times out while the
task is still active, wait again instead of busy-polling. Use only the terminal output below.
A failed or cancelled task follows the fallback after Parent processing.

`,
};

/**
 * 生成 Ship 阶段的子任务派发协议片段
 *
 * 由 ship Skill 的测试覆盖和计划完成度分段消费
 * @param ctx 构建上下文
 * @param fragment 协议片段名称
 * @returns 当前宿主对应的协议片段
 */
export function genShipSubagentProtocol(ctx: BuildContext, fragment?: string): string {
    if (!fragment) {
        throw new Error("SHIP_SUBAGENT_PROTOCOL requires a fragment name");
    }
    const fragments = (ctx.hostName ?? "claude") === "codex"
        ? CODEX_FRAGMENTS
        : CLAUDE_FRAGMENTS;
    // 只查片段表自己的名字，防止原型链名字被当作合法片段
    const value = Object.hasOwn(fragments, fragment) ? fragments[fragment] : undefined;
    if (value === undefined) {
        throw new Error(`unknown SHIP_SUBAGENT_PROTOCOL fragment "${fragment}"`);
    }
    return value;
}
