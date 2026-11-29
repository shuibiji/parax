/**
 * @fileoverview 验证提问工具失败后的会话类型回退指令
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
import {isErrorResponse} from "../hosts/claude/hooks/auq-error-fallback-hook.ts";

const ROOT = join(import.meta.dir, "..");
const HOOK = join(ROOT, "hosts", "claude", "hooks", "auq-error-fallback-hook");

let home = "";
let state = "";

/**
 * 执行提问失败回退 Hook
 * @param input Hook 输入
 * @param env 环境变量覆盖值
 * @returns 子进程结果
 */
function runHook(input: unknown, env: Record<string, string> = {}) {
    const result = spawnSync(HOOK, [], {
        input: typeof input === "string" ? input : JSON.stringify(input),
        encoding: "utf8",
        timeout: 5000,
        env: {...process.env, HOME: home, PARAX_STATE_ROOT: state, ...env},
    });
    return {status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? ""};
}

/**
 * 解析 Hook 的结构化输出
 * @param input Hook 输入
 * @param env 环境变量覆盖值
 * @returns Hook 输出
 */
function output(input: unknown, env: Record<string, string> = {}) {
    return JSON.parse(runHook(input, env).stdout) as {
        hookSpecificOutput?: {hookEventName?: string; additionalContext?: string};
    };
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-auq-home-"));
    state = mkdtempSync(join(tmpdir(), "parax-auq-state-"));
});

afterEach(() => {
    rmSync(home, {recursive: true, force: true});
    rmSync(state, {recursive: true, force: true});
});

describe("AUQ failure fallback", () => {
    test("classifies null, empty, explicit errors, and missing-result text", () => {
        for (const response of [null, undefined, "", "Tool result missing", {is_error: true}, {isError: true}, {error: "failed"}, {content: "tool result missing"}, {content: [{text: "Tool Result Missing"}]}]) {
            expect(isErrorResponse(response)).toBe(true);
        }
        for (const response of ["answered", {content: "answered"}, {content: [{text: "answered"}]}, {ok: true}, 0, false]) {
            expect(isErrorResponse(response)).toBe(false);
        }
    });

    test("the live hook handles pending questions, direct text and one retry in that order", () => {
        for (const kind of ["spawned", "interactive"] as const) {
            const result = runHook({
                hook_event_name: "PostToolUseFailure",
                tool_name: "AskUserQuestion",
                tool_response: null,
            }, {PARAX_SESSION_KIND: kind});
            expect(result.status, result.stderr).toBe(0);
            const text = JSON.parse(result.stdout).hookSpecificOutput.additionalContext as string;
            expect(text).toMatch(/may already have been shown, wait for the answer; do not retry or ask again in chat/);
            expect(text).toMatch(/never shown and the skill calls for a text question, follow the session rule now\. Otherwise, retry the same call once if not already retried/);
            expect(text).toContain("If the retry may have shown the question, wait");
            if (kind === "spawned") {
                expect(text).toContain("within the authority the user gave you");
                expect(text).toContain("requires the user's own approval, leave it pending");
                expect(text).toContain("Do not send a text question");
            } else {
                expect(text).toContain("present the skill's choices in chat and wait");
                expect(text).toContain("if the skill includes it");
                expect(text).not.toMatch(/Completeness|\(recommended\)/);
            }
        }
    });

    test("malformed stdin and unrelated tools fail open while preserving event", () => {
        const malformed = runHook("not-json");
        expect(malformed.status).toBe(0);
        expect(JSON.parse(malformed.stdout)).toEqual({hookSpecificOutput: {hookEventName: "PostToolUse"}});

        for (const hookEventName of ["PostToolUse", "PostToolUseFailure"]) {
            expect(output({hook_event_name: hookEventName, tool_name: "Bash", tool_response: null})).toEqual({
                hookSpecificOutput: {hookEventName},
            });
        }
    });

    test("injects only for native and MCP AUQ failures, and echoes event", () => {
        for (const kind of ["spawned", "interactive"] as const) {
            const hookEventName = kind === "spawned" ? "PostToolUse" : "PostToolUseFailure";
            const hook = output({
                hook_event_name: hookEventName,
                tool_name: kind === "interactive" ? "mcp__parax__AskUserQuestion" : "AskUserQuestion",
                tool_response: {is_error: true},
            }, {PARAX_SESSION_KIND: kind});
            expect(hook.hookSpecificOutput?.hookEventName).toBe(hookEventName);
            expect(hook.hookSpecificOutput?.additionalContext).toContain(`SESSION_KIND=${kind}`);
        }
        expect(output({hook_event_name: "PostToolUseFailure", tool_name: "AskUserQuestion", tool_response: "answer"})).toEqual({
            hookSpecificOutput: {hookEventName: "PostToolUseFailure"},
        });
    });

    test("defaults an unknown event to PostToolUse and uses interactive fallback", () => {
        const hook = output({hook_event_name: "Other", tool_name: "AskUserQuestion", tool_response: null});
        expect(hook.hookSpecificOutput?.hookEventName).toBe("PostToolUse");
        expect(hook.hookSpecificOutput?.additionalContext).toContain("SESSION_KIND=interactive");
    });
});
