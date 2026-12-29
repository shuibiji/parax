/**
 * @fileoverview 验证 Ship 子任务协议片段的宿主差异和非法名字
 */
import {describe, expect, test} from "bun:test";

import type {BuildContext} from "../scripts/resolvers/index.ts";
import {genShipSubagentProtocol} from "../scripts/resolvers/gen-ship-subagent-protocol.ts";

/**
 * 构造指定宿主的最小构建上下文
 * @param hostName 宿主名称
 */
function context(hostName: string): BuildContext {
    return {skillName: "ship", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/", hostName};
}

describe("genShipSubagentProtocol", () => {
    test.each(["claude", "codex", "agy"])("%s rejects missing, empty, unknown and inherited fragment names", (host) => {
        const ctx = context(host);
        expect(() => genShipSubagentProtocol(ctx)).toThrow("SHIP_SUBAGENT_PROTOCOL requires a fragment name");
        expect(() => genShipSubagentProtocol(ctx, "")).toThrow("SHIP_SUBAGENT_PROTOCOL requires a fragment name");
        for (const name of ["missing", "constructor", "__proto__"]) {
            expect(() => genShipSubagentProtocol(ctx, name)).toThrow(`unknown SHIP_SUBAGENT_PROTOCOL fragment "${name}"`);
        }
    });

    test.each(["claude", "codex", "agy"])("%s checks current-workspace dispatch before either audit", (host) => {
        for (const kind of ["coverage", "completion"]) {
            const text = genShipSubagentProtocol(context(host), `${kind}-dispatch`).replace(/\s+/g, " ");
            expect(text).toContain("Use the current workspace only. Do not use worktree or remote isolation or create a worktree.");
            expect(text).toContain("If same-workspace dispatch is unavailable, use the inline fallback without calling the tool.");
            expect(text.includes("foreground")).toBe(host === "claude");
        }
    });

    test("defaults to Claude for all five fragments when the host is omitted", () => {
        const claude = context("claude");
        const defaultContext = {...claude};
        delete defaultContext.hostName;
        for (const name of ["coverage-dispatch", "coverage-collect", "completion-standalone", "completion-dispatch", "completion-collect"]) {
            expect(genShipSubagentProtocol(defaultContext, name)).toBe(genShipSubagentProtocol(claude, name));
        }
    });

    test("Claude dispatches in the current workspace, returns only the conclusion, and needs no collect step", () => {
        const ctx = context("claude");
        for (const fragment of ["coverage-dispatch", "completion-dispatch"]) {
            const output = genShipSubagentProtocol(ctx, fragment).replace(/\s+/g, " ");
            expect(output).toContain("foreground, current-workspace execution using `subagent_type: \"general-purpose\"`.");
            expect(output.match(/Do not use worktree or remote isolation/g)).toHaveLength(1);
            expect(output).toContain("If the Agent tool schema requires isolation, same-workspace dispatch is unavailable.");
        }
        const coverage = genShipSubagentProtocol(ctx, "coverage-dispatch").replace(/\s+/g, " ");
        expect(coverage).not.toContain("generated tests and commits must land on the current business branch");
        expect(coverage).toContain("Generated tests must stay in the current workspace for the parent to commit.");
        expect(coverage).toContain("the audit runs in a fresh context window and the parent sees only the conclusion, not intermediate file reads.");
        expect(genShipSubagentProtocol(ctx, "completion-dispatch").replace(/\s+/g, " "))
            .toContain("the subagent uses the supplied Plan snapshot and reads the referenced code in a fresh context and the parent receives only the conclusion.");
        expect(genShipSubagentProtocol(ctx, "coverage-collect")).toBe("");
        expect(genShipSubagentProtocol(ctx, "completion-collect")).toBe("");
        expect(genShipSubagentProtocol(ctx, "completion-standalone")).toBe("do **not** call an Agent for Step 8");
    });

    test("AGY collects each audit's terminal result and skips standalone dispatch", () => {
        const ctx = context("agy");
        for (const audit of ["coverage", "completion"]) {
            const dispatch = genShipSubagentProtocol(ctx, `${audit}-dispatch`);
            expect(dispatch).toContain("`invoke_subagent`");
            expect(dispatch).toContain("fresh context");
            expect(dispatch).toContain("current workspace");
            const collect = genShipSubagentProtocol(ctx, `${audit}-collect`);
            expect(collect).toContain("`send_message`");
            expect(collect).toContain("matching terminal result");
            expect(collect).toContain("wait timeout");
            expect(collect).toContain("inline fallback");
            expect(dispatch + collect).not.toMatch(/Agent tool|spawn_agent|wait_agent/);
        }
        expect(genShipSubagentProtocol(ctx, "completion-standalone")).toBe("do **not** call `invoke_subagent` for Step 8");
    });

    test("Codex spawns with a fresh context and collects only the matching final notification", () => {
        const ctx = context("codex");
        for (const [prefix, task, taskName] of [["coverage", "COVERAGE_AGENT_TASK", "coverage_audit"], ["completion", "PLAN_AUDIT_AGENT_TASK", "plan_completion_audit"]] as const) {
            const dispatch = genShipSubagentProtocol(ctx, `${prefix}-dispatch`).replace(/\s+/g, " ");
            expect(dispatch).toContain("with `spawn_agent`.** Pass the complete prompt below as `message` and set `fork_turns: \"none\"`");
            expect(dispatch).toContain(`Use \`task_name: "${taskName}"\`.`);
            expect(dispatch).toContain(`Save the returned canonical \`task_name\` as \`${task}\`.`);
            const collect = genShipSubagentProtocol(ctx, `${prefix}-collect`).replace(/\s+/g, " ");
            expect(collect).toContain(`use the \`Payload\` of the \`FINAL_ANSWER\` notification whose \`Sender\` matches \`${task}\`.`);
            expect(collect).toContain("If dispatch failed before creating a task, report the error and go straight to this audit's inline fallback.");
            expect(collect).toMatch(/If that answer has already arrived, pass it to parent processing without waiting/i);
            expect(collect).toContain("While the task is active, use `wait_agent` with `timeout_ms: 300000`");
            expect(collect).toContain("A wait timeout, a status summary, an ordinary `MESSAGE`, or an update from another task is not an audit result.");
            expect(collect).toContain("is not an audit result. Do not busy-poll or start the inline fallback");
            expect(collect).toContain("Handle any user input first. Honor requests to pause, stop, or change the audit; otherwise continue collecting the same task.");
            expect(collect).toContain("If the audit itself fails, times out, is cancelled, or ends without a usable final answer, report what happened and use its inline fallback only if the audit is still requested.");
        }
        expect(genShipSubagentProtocol(ctx, "completion-standalone")).toBe("do **not** call `spawn_agent` for Step 8");
    });
});
