/**
 * @fileoverview 验证 Claude Careful Hook 的会话激活、清理和询问决策
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const HOOK = join(ROOT, "hosts", "claude", "hooks", "careful-hook");
const SESSION_ID = "12345678-1234-4234-8234-123456789abc";

let sandbox = UNINITIALIZED_DIR;
let env: NodeJS.ProcessEnv;

type HookRun = {status: number | null; stdout: string; stderr: string};

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-careful-hook-"));
    env = {
        ...process.env,
        HOME: sandbox,
        PARAX_STATE_ROOT: join(sandbox, ".parax"),
    };
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

/**
 * 执行真实 Careful Hook 包装器
 * @param input Hook 标准输入
 * @returns 退出码与输出
 */
function runHook(input: unknown): HookRun {
    const result = spawnSync(HOOK, [], {
        input: typeof input === "string" ? input : JSON.stringify(input),
        encoding: "utf8",
        timeout: 5000,
        env,
    });
    return {
        status: result.status,
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
    };
}

/**
 * 解析 Hook 的 JSON 输出
 * @param input Hook 标准输入
 * @returns Hook 结果对象
 */
function output(input: unknown): Record<string, unknown> {
    return JSON.parse(runHook(input).stdout) as Record<string, unknown>;
}

/**
 * 激活当前会话的 Careful 状态
 * @param sessionId Claude 会话编号
 */
function activate(sessionId = SESSION_ID): void {
    expect(output({
        session_id: sessionId,
        hook_event_name: "PreToolUse",
        tool_name: "Skill",
        tool_input: {skill: "parax:careful", args: ""},
    })).toEqual({});
}

/**
 * 构造 Bash PreToolUse 输入
 * @param command Bash 命令
 * @param sessionId Claude 会话编号
 * @returns Hook 输入
 */
function bashInput(command: string, sessionId = SESSION_ID): Record<string, unknown> {
    return {
        session_id: sessionId,
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: {command},
    };
}

describe("Claude careful hook wrapper", () => {
    test("plugin hooks activate Careful through Skill and enforce later Bash calls", () => {
        const config = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8")) as {
            hooks: Record<string, Array<{
                matcher?: string;
                hooks: Array<{command?: string}>;
            }>>;
        };
        const carefulCommand = '"${PARAX_ROOT}"/hosts/claude/hooks/careful-hook';
        const preToolUse = config.hooks["PreToolUse"] ?? [];
        const activation = preToolUse.find((entry) => entry.matcher === "Skill|Bash");
        expect(activation?.hooks.map((hook) => hook.command)).toEqual([carefulCommand]);
        expect((config.hooks["SessionEnd"] ?? [])
            .flatMap((entry) => entry.hooks.map((hook) => hook.command)))
            .toContain(carefulCommand);

        const skill = readFileSync(join(ROOT, "skills", "careful", "SKILL.md.tmpl"), "utf8");
        expect(skill).not.toContain("hooks:\n");
    });

    test("generated prose explains persistent plugin-level activation", () => {
        const skill = readFileSync(join(ROOT, "skills", "careful", "SKILL.md"), "utf8");
        expect(skill).toContain("Active for the current conversation after invocation.");
        expect(skill).toContain("plugin-level Hook records the current Claude session");
        expect(skill).toContain("`SessionEnd` removes that session state");
        expect(skill).not.toContain("skill's hook is session-scoped");
    });

    test("malformed JSON fails open with an empty hook result", () => {
        const result = runHook("not-json");
        expect(result.status).toBe(0);
        expect(result.stdout).toBe("{}");
    });

    test("destructive commands pass before Careful is activated", () => {
        expect(output(bashInput("rm -rf src"))).toEqual({});
    });

    test("unrelated Skill calls do not activate Careful", () => {
        expect(output({
            session_id: SESSION_ID,
            hook_event_name: "PreToolUse",
            tool_name: "Skill",
            tool_input: {skill: "parax:learn", args: ""},
        })).toEqual({});
        expect(output(bashInput("git reset --hard HEAD~1"))).toEqual({});
    });

    test("activated sessions allow ordinary and explicitly safe commands", () => {
        activate();
        for (const command of [
            "printf 'hello'",
            "git push --force-with-lease origin feature",
            "rm -rf node_modules dist build",
        ]) {
            expect(output(bashInput(command))).toEqual({});
        }
    });

    test("activated sessions ask before destructive commands", () => {
        activate();
        for (const command of [
            "rm -rf src",
            "rm -rf ../outside",
            "rm -rf dist && echo done",
            "DROP TABLE users",
            "git push --force origin main",
            "git reset --hard HEAD~1",
            "git checkout .",
            "kubectl delete pod app",
            "docker rm -f container",
        ]) {
            const hook = output(bashInput(command)) as {
                hookSpecificOutput?: {
                    hookEventName?: string;
                    permissionDecision?: string;
                    permissionDecisionReason?: string;
                };
            };
            expect(hook.hookSpecificOutput?.hookEventName).toBe("PreToolUse");
            expect(hook.hookSpecificOutput?.permissionDecision).toBe("ask");
            expect(hook.hookSpecificOutput?.permissionDecisionReason).toContain(command);
        }
    });

    test("activation state is private and keyed without exposing the session ID", () => {
        activate();
        const sessions = join(env.PARAX_STATE_ROOT!, "claude-hooks", "sessions");
        expect(statSync(sessions).mode & 0o777).toBe(0o700);
        const entries = readdirSync(sessions);
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatch(/^[a-f0-9]{64}$/);
        expect(entries[0]).not.toContain(SESSION_ID);
        const marker = join(sessions, entries[0]!, "careful");
        expect(existsSync(marker)).toBe(true);
        expect(statSync(marker).mode & 0o777).toBe(0o600);
    });

    test("SessionEnd removes activation before a later command", () => {
        activate();
        expect(output(bashInput("rm -rf src"))).not.toEqual({});
        expect(output({
            session_id: SESSION_ID,
            hook_event_name: "SessionEnd",
        })).toEqual({});
        expect(output(bashInput("rm -rf src"))).toEqual({});
    });

    test("an absent session or command passes instead of leaking activation", () => {
        activate();
        expect(output({
            hook_event_name: "PreToolUse",
            tool_name: "Bash",
            tool_input: {command: "rm -rf src"},
        })).toEqual({});
        expect(output({
            session_id: SESSION_ID,
            hook_event_name: "PreToolUse",
            tool_name: "Bash",
            tool_input: {},
        })).toEqual({});
    });
});
