/**
 * @fileoverview 验证 Claude Careful Hook 的接线、放行和询问决策
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const HOOK = join(ROOT, "hosts", "claude", "hooks", "careful-hook");

type HookRun = {status: number | null; stdout: string; stderr: string};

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

describe("Claude careful hook wrapper", () => {
    test("skill frontmatter wires every Bash call to the real wrapper", () => {
        const skill = readFileSync(join(ROOT, "skills", "careful", "SKILL.md.tmpl"), "utf8");
        expect(skill).toContain('matcher: "Bash"');
        expect(skill).toContain('command: "${PARAX_ROOT}/hosts/claude/hooks/careful-hook"');
    });

    test("generated prose scopes activation to the current conversation", () => {
        const skill = readFileSync(join(ROOT, "skills", "careful", "SKILL.md"), "utf8");
        expect(skill).toContain("Active for the current conversation after invocation.");
        expect(skill).toContain(
            "To deactivate it, end the conversation or start a new one; this skill's hook is session-scoped.",
        );
        expect(skill).not.toContain("Always active once installed.");
        expect(skill).not.toContain("no need to keep the skill loaded");
    });

    test("malformed JSON fails open with an empty hook result", () => {
        const result = runHook("not-json");
        expect(result.status).toBe(0);
        expect(result.stdout).toBe("{}");
    });

    test("allows ordinary commands, safe force-with-lease, and whitelisted cleanup", () => {
        for (const command of [
            "printf 'hello'",
            "git push --force-with-lease origin feature",
            "rm -rf node_modules dist build",
        ]) {
            expect(output({tool_input: {command}})).toEqual({});
        }
    });

    test("asks before destructive commands and keeps the PreToolUse decision shape", () => {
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
            const hook = output({tool_input: {command}}) as {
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

    test("treats an absent command as a pass rather than blocking the tool", () => {
        expect(output({})).toEqual({});
        expect(output({tool_input: {}})).toEqual({});
    });
});
