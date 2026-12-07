/**
 * @fileoverview 构建 Ship 阶段的子任务派发协议
 */

import type {BuildContext} from ".";

// Claude 宿主使用的协议片段
const CLAUDE_FRAGMENTS: Record<string, string> = {
    "coverage-dispatch": `**Dispatch this step as a subagent** when the Agent tool supports foreground,
current-workspace execution using \`subagent_type: "general-purpose"\`. Do not use worktree or remote
isolation: generated tests must stay in the current workspace for the parent to commit. If the Agent tool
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

/**
 * 生成 Codex 宿主收集子任务结果的规则
 * @param agentTask 派发时保存规范任务名的变量名
 * @returns 收集规则
 */
function codexCollect(agentTask: string): string {
    return `**Collect the audit result before parent processing.** If dispatch failed before creating a task,
report the error and go straight to this audit's inline fallback. After a successful dispatch, use the
\`Payload\` of the \`FINAL_ANSWER\` notification whose \`Sender\` matches \`${agentTask}\`. If that answer
has already arrived, pass it to Parent processing without waiting.

While the task is active, use \`wait_agent\` with \`timeout_ms: 300000\` and look for the matching final
answer each time the wait returns. A wait timeout, a status summary, an ordinary \`MESSAGE\`, or an update
from another task is not an audit result. Do not busy-poll or start the inline fallback on that basis.
Handle any user input first. Honor requests to pause, stop, or change the audit; otherwise continue
collecting the same task. If the audit itself fails, times out, is cancelled, or ends without a usable final
answer, report what happened and use its inline fallback only if the audit is still requested.

`;
}

// Codex 宿主使用的协议片段
const CODEX_FRAGMENTS: Record<string, string> = {
    "coverage-dispatch": `**Dispatch this step with \`spawn_agent\`.** Pass the complete prompt below as
\`message\` and set \`fork_turns: "none"\` so the audit starts without the parent's prior
conclusions. Use \`task_name: "coverage_audit"\`. Save the returned canonical \`task_name\` as
\`COVERAGE_AGENT_TASK\`.`,
    "coverage-collect": codexCollect("COVERAGE_AGENT_TASK"),
    "completion-standalone": "do **not** call `spawn_agent` for Step 8",
    "completion-dispatch": `**Dispatch the pipeline audit with \`spawn_agent\`.** Pass the complete prompt
below as \`message\` and set \`fork_turns: "none"\` so the audit starts without the parent's
prior conclusions. Use \`task_name: "plan_completion_audit"\`. Save the returned canonical \`task_name\`
as \`PLAN_AUDIT_AGENT_TASK\`.`,
    "completion-collect": codexCollect("PLAN_AUDIT_AGENT_TASK"),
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
