/**
 * @fileoverview 验证提问工具失败后的会话类型回退指令
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
import {isEmptyCodexAnswerResponse, isErrorResponse} from "../lib/platform/question-fallback.ts";
import {isTransientApiErrorMessage} from "../lib/recovery/recovery.ts";

const ROOT = join(import.meta.dir, "..");
const WINDOWS = process.platform === "win32";
const HOOK = join(ROOT, "hooks", "claude", "auq-error-fallback-hook");

let home = "";
let state = "";

/**
 * 执行提问失败回退 Hook
 * @param input Hook 输入
 * @param env 环境变量覆盖值
 * @returns 子进程结果
 */
function runHook(input: unknown, env: Record<string, string> = {}) {
    const args = WINDOWS ? ["/d", "/s", "/c", `""${HOOK}.cmd""`] : [];
    const result = spawnSync(WINDOWS ? process.env.ComSpec! : HOOK, args, {
        windowsVerbatimArguments: WINDOWS,
        input: typeof input === "string" ? input : JSON.stringify(input),
        encoding: "utf8",
        timeout: 5000,
        env: {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: state, ...env},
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
    const result = runHook(input, env);
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout) as {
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

    test("returns a complete result after two seconds with stdin still open", async () => {
        const child = Bun.spawn([process.execPath, `${HOOK}.ts`], {
            env: {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: state},
            stdin: "pipe", stdout: "pipe", stderr: "pipe", timeout: 4500,
        });
        const start = Date.now();
        child.stdin.write(JSON.stringify({hook_event_name: "PostToolUse", tool_name: "Bash"}));
        await child.stdin.flush();
        expect(await child.exited).toBe(0);
        expect(Date.now() - start).toBeGreaterThanOrEqual(1900);
        expect(await new Response(child.stdout).json()).toEqual({hookSpecificOutput: {hookEventName: "PostToolUse"}});
    });

    test("the live hook handles pending questions, direct text and one retry in that order", () => {
        for (const kind of ["spawned", "interactive"] as const) {
            const result = runHook({
                hook_event_name: "PostToolUseFailure",
                tool_name: "AskUserQuestion",
                error: "tool unavailable",
                is_interrupt: false,
            }, {PARAX_SESSION_KIND: kind});
            expect(result.status, result.stderr).toBe(0);
            const text = JSON.parse(result.stdout).hookSpecificOutput.additionalContext as string;
            expect(text).toStartWith("If the question may have reached the user, wait for the original answer. If it was never shown, follow the skill's own instructions to stop or ask in text. Otherwise retry the same call at most once. Use any answer it returns. If delivery is uncertain, wait. If it definitely failed again before showing the question, follow the session rule below.");
            if (kind === "spawned") {
                expect(text).toEndWith("SESSION_KIND=spawned. Do not ask in chat. Take a recommended option only within the authority the user gave you. Leave decisions that need the user's own approval pending.");
            } else {
                expect(text).toEndWith("SESSION_KIND=interactive. Ask the same question in chat and wait. Use the skill's question format if it has one.");
                expect(text).not.toMatch(/Completeness|\(recommended\)/);
            }
        }
    });

    test("malformed stdin and unrelated tools fail open while preserving event", () => {
        for (const input of ["", "   ", "not-json", {}, {hook_event_name: "Other"}]) {
            expect(runHook(input)).toEqual({status: 0, stdout: "", stderr: ""});
        }

        expect(readFileSync(join(state, "hook-errors.log"), "utf8")).toContain("stdin parse:");
        for (const hookEventName of ["PostToolUse", "PostToolUseFailure"]) {
            expect(output({hook_event_name: hookEventName, tool_name: "Bash", tool_response: null})).toEqual({
                hookSpecificOutput: {hookEventName},
            });
        }
    });

    test.each(["claude/auq-error-fallback", "codex/question-fallback", "codex/recovery"])("%s exits silently without Bun", name => {
        if (!WINDOWS) {
            symlinkSync(Bun.which("bash")!, join(home, "bash"));
        }
        const entry = join(ROOT, "hooks", `${name}-hook`);
        const args = WINDOWS ? ["/d", "/s", "/c", `""${entry}.cmd""`] : [];
        const result = spawnSync(WINDOWS ? process.env.ComSpec! : entry, args, {
            windowsVerbatimArguments: WINDOWS, input: "{", encoding: "utf8",
            env: {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: state, USERPROFILE: home, BUN_INSTALL: "",
                PATH: WINDOWS ? `${process.env.SystemRoot}\\System32` : home},
        });
        expect([result.status, result.stdout, result.stderr]).toEqual([0, "", ""]);
    });

    test("creates a private log directory and file on the first parse error", () => {
        const root = join(home, "new-state");
        expect(runHook("{", {PARAX_STATE_ROOT: root})).toEqual({status: 0, stdout: "", stderr: ""});
        const log = join(root, "hook-errors.log");
        expect(readFileSync(log, "utf8")).toContain("stdin parse:");
        if (!WINDOWS) {
            expect(statSync(root).mode & 0o777).toBe(0o700);
            expect(statSync(log).mode & 0o777).toBe(0o600);
        }
    });

    test("logs malformed input below HOME when the state root is empty", () => {
        const preload = join(home, "system-home.ts");
        writeFileSync(preload, `import {mock} from "bun:test";
import * as os from "node:os";
mock.module("node:os", () => ({...os, homedir: () => process.env.USERPROFILE}));`);
        expect(runHook("not-json", {PARAX_STATE_ROOT: "", USERPROFILE: state, BUN_OPTIONS: `--preload=${preload}`}))
            .toEqual({status: 0, stdout: "", stderr: ""});
        expect(readFileSync(join(home, ".parax", "hook-errors.log"), "utf8")).toContain("stdin parse:");
    });

    test("injects only for native and MCP AUQ failures, and echoes event", () => {
        for (const kind of ["spawned", "interactive"] as const) {
            const hookEventName = kind === "spawned" ? "PostToolUse" : "PostToolUseFailure";
            const hook = output({
                hook_event_name: hookEventName,
                tool_name: kind === "interactive" ? "mcp__parax__AskUserQuestion" : "AskUserQuestion",
                ...(hookEventName === "PostToolUse" ? {tool_response: {is_error: true}} : {error: "failed"}),
            }, {PARAX_SESSION_KIND: kind});
            expect(hook.hookSpecificOutput?.hookEventName).toBe(hookEventName);
            expect(hook.hookSpecificOutput?.additionalContext).toContain(`SESSION_KIND=${kind}`);
        }
        for (const tool_name of ["AskUserQuestion", "mcp__parax__AskUserQuestion"]) {
            expect(output({hook_event_name: "PostToolUse", tool_name, tool_response: "answer"})).toEqual({
                hookSpecificOutput: {hookEventName: "PostToolUse"},
            });
        }
    });

    test("injects the question fallback for object and boolean errors", () => {
        for (const error of [{message: "failed"}, true]) {
            const hook = output({
                hook_event_name: "PostToolUseFailure", tool_name: "AskUserQuestion", error,
            }, {PARAX_SESSION_KIND: "spawned"});
            expect(hook.hookSpecificOutput?.hookEventName).toBe("PostToolUseFailure");
            expect(hook.hookSpecificOutput?.additionalContext).toContain("SESSION_KIND=spawned");
        }
    });

    test("an interrupted question or a failure without an error echoes only the event", () => {
        for (const payload of [{error: "interrupted", is_interrupt: true}, {tool_response: null}, {error: false}, {error: "   "}]) {
            for (const kind of ["spawned", "interactive"]) {
                expect(output({hook_event_name: "PostToolUseFailure", tool_name: "AskUserQuestion", ...payload}, {PARAX_SESSION_KIND: kind})).toEqual({
                    hookSpecificOutput: {hookEventName: "PostToolUseFailure"},
                });
            }
        }
    });

    test("a missing tool result waits for the original answer in an interactive session", () => {
        const hook = output({hook_event_name: "PostToolUse", tool_name: "AskUserQuestion", tool_response: "Tool result missing"}, {PARAX_SESSION_KIND: ""});
        expect(hook.hookSpecificOutput?.hookEventName).toBe("PostToolUse");
        expect(hook.hookSpecificOutput?.additionalContext).toStartWith("If the question may have reached the user, wait for the original answer.");
        expect(hook.hookSpecificOutput?.additionalContext).toContain("SESSION_KIND=interactive");
    });
});

test("Codex detects empty answers among the returned questions", () => {
    const answered = {answers: ["Option A"]};
    expect(isEmptyCodexAnswerResponse({answers: {first: answered}})).toBe(false);
    expect(isEmptyCodexAnswerResponse({answers: {first: answered, second: {answers: []}}})).toBe(true);
    expect(isEmptyCodexAnswerResponse({answers: {first: {answers: [" "]}}})).toBe(true);
    expect(isEmptyCodexAnswerResponse({answers: {}})).toBe(true);
    expect(isEmptyCodexAnswerResponse({})).toBe(true);
});

test("transient error messages exclude login and input failures", () => {
    for (const message of ["rate_limit", "overloaded", "server_error", "HTTP 503", "429 Too Many Requests"]) {
        expect(isTransientApiErrorMessage(message)).toBe(true);
    }
    for (const message of ["401 Unauthorized", "invalid_request: maximum 500 tokens", "invalid_request", "model_not_found", "cancelled"]) {
        expect(isTransientApiErrorMessage(message)).toBe(false);
    }
});
