import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const HOOK = join(ROOT, "hosts", "claude", "hooks", "careful-hook");

type HookRun = {status: number | null; stdout: string; stderr: string};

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

function output(input: unknown): Record<string, unknown> {
    return JSON.parse(runHook(input).stdout) as Record<string, unknown>;
}

describe("Claude careful hook wrapper", () => {
    test("skill frontmatter wires every Bash call to the real wrapper", () => {
        const skill = readFileSync(join(ROOT, "skills", "careful", "SKILL.md.tmpl"), "utf8");
        expect(skill).toContain('matcher: "Bash"');
        expect(skill).toContain('command: "${CLAUDE_PLUGIN_ROOT}/hosts/claude/hooks/careful-hook"');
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
