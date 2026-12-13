/**
 * @fileoverview 验证 Codex 原生提问回执的空答、漏答和取消处理
 */
import {expect, test} from "bun:test";
import {join} from "node:path";

const HOOK = join(import.meta.dir, "../hosts/codex/hooks/question-fallback-hook");
const event = {
    hook_event_name: "PostToolUse",
    tool_name: "request_user_input",
    tool_input: {questions: [{id: "choice"}]},
};
const answer = {answers: {choice: {answers: ["Blue"]}}};

/**
 * 通过可执行入口回放原生提问事件
 * @param input 工具回执
 * @param kind 会话类型
 */
function run(input: unknown, kind = "interactive"): string {
    const result = Bun.spawnSync([HOOK], {
        env: {...process.env, PARAX_SESSION_KIND: kind},
        stdin: Buffer.from(JSON.stringify(input)),
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString();
}

test("accepts a complete answer and stays silent on interruption and unrelated tools", () => {
    expect(run({...event, tool_response: JSON.stringify(answer)})).toBe("");
    expect(run({hook_event_name: "Interrupt"})).toBe("");
    expect(run({...event, tool_name: "Bash"})).toBe("");
});

test("returns interactive guidance for missing, empty and blank answers", () => {
    for (const response of [undefined, {}, {answers: {}}, {answers: {choice: {answers: []}}},
        {answers: {choice: {answers: [" "]}}}]) {
        const output = JSON.parse(run({...event, tool_response: JSON.stringify(response)}));
        expect(output.hookSpecificOutput.hookEventName).toBe("PostToolUse");
        expect(output.hookSpecificOutput.additionalContext).toContain("SESSION_KIND=interactive. Ask the same question in chat and wait.");
    }
});

test("detects omitted question IDs and respects spawned session boundaries", () => {
    const tool_input = {questions: [{id: "choice"}, {id: "second"}]};
    const output = JSON.parse(run({...event, tool_input, tool_response: JSON.stringify(answer)}, "spawned"));
    expect(output.hookSpecificOutput.additionalContext).toContain("SESSION_KIND=spawned. Do not ask in chat.");
    const complete = {answers: {...answer.answers, second: {answers: ["Red"]}}};
    expect(run({...event, tool_input, tool_response: JSON.stringify(complete)})).toBe("");
});
