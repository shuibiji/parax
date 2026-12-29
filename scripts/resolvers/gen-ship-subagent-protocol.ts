/**
 * @fileoverview 构建 Ship 阶段的子任务派发协议
 */

import type {BuildContext} from ".";

// 两项审计都须先确认能在当前工作区派发
const DISPATCH_GATE = `Inspect the host tool schema before dispatch. Use the current workspace only.
Do not use worktree or remote isolation or create a worktree. If same-workspace dispatch is unavailable,
use the inline fallback without calling the tool. Otherwise dispatch before starting the audit in the parent.`;

// Claude 宿主使用的协议片段
const CLAUDE_FRAGMENTS: Record<string, string> = {
    "coverage-dispatch": `${DISPATCH_GATE}

**Dispatch this step as a subagent** when the Agent tool supports foreground,
current-workspace execution using \`subagent_type: "general-purpose"\`. Generated tests must stay
in the current workspace for the parent to commit. If the Agent tool schema requires isolation,
same-workspace dispatch is unavailable.
When dispatch is available, the audit runs in a fresh context window and the parent sees only the
conclusion, not intermediate file reads.`,
    "coverage-collect": "",
    "completion-standalone": "do **not** call an Agent for Step 8",
    "completion-dispatch": `${DISPATCH_GATE}

**Dispatch the pipeline audit as a subagent** when the Agent tool supports
foreground, current-workspace execution using \`subagent_type: "general-purpose"\`. The audit must read
the current business branch. If the Agent tool schema requires isolation, same-workspace dispatch is unavailable.
When dispatch is available, the subagent uses the supplied Plan snapshot and reads the referenced code in a fresh context and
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
    "coverage-dispatch": `${DISPATCH_GATE}

**Dispatch this step with \`spawn_agent\`.** Pass the complete prompt below as
\`message\` and set \`fork_turns: "none"\` so the audit starts without the parent's prior
conclusions. Use \`task_name: "coverage_audit"\`. Save the returned canonical \`task_name\` as
\`COVERAGE_AGENT_TASK\`.`,
    "coverage-collect": codexCollect("COVERAGE_AGENT_TASK"),
    "completion-standalone": "do **not** call `spawn_agent` for Step 8",
    "completion-dispatch": `${DISPATCH_GATE}

**Dispatch the pipeline audit with \`spawn_agent\`.** Pass the complete prompt
below as \`message\` and set \`fork_turns: "none"\` so the audit starts without the parent's
prior conclusions. Use \`task_name: "plan_completion_audit"\`. Save the returned canonical \`task_name\`
as \`PLAN_AUDIT_AGENT_TASK\`.`,
    "completion-collect": codexCollect("PLAN_AUDIT_AGENT_TASK"),
};

// 两项审计都只接收本次派发的最终结论
const AGY_COLLECT = `**Collect the matching terminal result before parent processing.** Check the saved subagent ID
on each \`send_message\` or event wake-up. Use a completed audit's final answer as soon as it arrives.
Progress, a wait timeout or another task's message leaves this audit pending. Keep waiting for the same
subagent without polling or restarting. Honor user requests to pause, stop or change the audit first.
If dispatch created no task, or the audit fails, times out, is cancelled or ends without a usable answer,
report the cause and use the inline fallback only if the audit is still requested.

`;

// AGY 在当前工作区派发审计，按各自的子代理标识收集结果
const AGY_FRAGMENTS: Record<string, string> = {
    "coverage-dispatch": `${DISPATCH_GATE}

**Dispatch the coverage audit with \`invoke_subagent\`.** Pass the complete prompt below in a fresh context without prior findings. Use the current workspace so generated tests stay with the parent for commit. Save the returned subagent ID.`,
    "coverage-collect": AGY_COLLECT,
    "completion-standalone": "do **not** call `invoke_subagent` for Step 8",
    "completion-dispatch": `${DISPATCH_GATE}

**Dispatch the pipeline audit with \`invoke_subagent\`.** Pass the complete prompt below in a fresh context without prior findings. Use the supplied Plan snapshot and read the referenced code in the current workspace. Save the returned subagent ID.`,
    "completion-collect": AGY_COLLECT,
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
    let fragments: Record<string, string>;
    if (ctx.hostName === "agy") {
        fragments = AGY_FRAGMENTS;
    } else if (ctx.hostName === "codex") {
        fragments = CODEX_FRAGMENTS;
    } else {
        fragments = CLAUDE_FRAGMENTS;
    }
    // 只查片段表自己的名字，防止原型链名字被当作合法片段
    const value = Object.hasOwn(fragments, fragment) ? fragments[fragment] : undefined;
    if (value === undefined) {
        throw new Error(`unknown SHIP_SUBAGENT_PROTOCOL fragment "${fragment}"`);
    }
    return value;
}
