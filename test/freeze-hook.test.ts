/**
 * @fileoverview 验证 Claude Freeze Hook 的注册、边界和失效保护
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const ROOT = join(import.meta.dir, "..");
const HOOK = join(ROOT, "hosts", "claude", "hooks", "freeze-hook");
const HOOKS_CONFIG = join(ROOT, "hooks", "hooks.json");
const STATE = join(tmpdir(), "parax-freeze-home-");

let home = "";
let boundary = "";

/**
 * 执行 Freeze Hook
 * @param input Hook 输入
 * @returns 进程结果
 */
function runHook(input: unknown): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync(HOOK, [], {
        input: typeof input === "string" ? input : JSON.stringify(input),
        encoding: "utf8",
        timeout: 5000,
        env: {...process.env, HOME: home},
    });
    return {
        status: result.status,
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
    };
}

/**
 * 解析 Hook JSON 输出
 * @param input Hook 输入
 * @returns 输出对象
 */
function output(input: unknown): Record<string, unknown> {
    return JSON.parse(runHook(input).stdout) as Record<string, unknown>;
}

/**
 * 读取 Hook 拒绝原因
 * @param input Hook 输入
 * @returns 拒绝原因
 */
function denyReason(input: unknown): string {
    const result = output(input) as {
        hookSpecificOutput?: {permissionDecisionReason?: string};
    };
    return result.hookSpecificOutput?.permissionDecisionReason ?? "";
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-freeze-home-"));
    boundary = join(home, "project");
});

afterEach(() => {
    rmSync(home, {recursive: true, force: true});
});

describe("Claude freeze hook wrapper", () => {
    test("self-managed hook registry keeps the Write/Edit guard active after the freeze skill finishes", () => {
        const config = JSON.parse(readFileSync(HOOKS_CONFIG, "utf8")) as {
            hooks: {PreToolUse?: Array<{matcher: string; hooks: Array<{command: string; timeout?: number}>}>};
        };
        const registration = config.hooks.PreToolUse?.find((entry) => entry.matcher === "Write|Edit");
        expect(registration, "freeze-hook is not registered for the plugin lifetime").toBeDefined();
        expect(registration?.hooks.map((hook) => hook.command)).toContain(
            '"${PARAX_ROOT}"/hosts/claude/hooks/freeze-hook',
        );

        const skill = readFileSync(join(ROOT, "skills", "freeze", "SKILL.md.tmpl"), "utf8");
        const frontmatterEnd = skill.indexOf("\n---", 4);
        expect(frontmatterEnd, "freeze frontmatter is malformed").toBeGreaterThan(0);
        expect(skill.slice(0, frontmatterEnd), "skill-lifetime hooks end when /freeze returns")
            .not.toContain("\nhooks:");
    });

    test("fails open when no freeze state exists", () => {
        const result = runHook({tool_input: {file_path: join(boundary, "src", "app.ts")}});
        expect(result.status).toBe(0);
        expect(result.stdout).toBe("{}");
    });

    test("passes paths inside the frozen boundary and its root", () => {
        const stateDir = join(home, ".parax");
        mkdirSync(stateDir, {recursive: true});
        const project = join(stateDir, "..", "project");
        writeFileSync(join(stateDir, "freeze-dir.txt"), project);
        expect(output({tool_input: {file_path: join(boundary, "src", "app.ts")}})).toEqual({});
        expect(output({tool_input: {file_path: boundary}})).toEqual({});
    });

    test("denies sibling and outside paths", () => {
        const stateDir = join(home, ".parax");
        mkdirSync(stateDir, {recursive: true});
        writeFileSync(join(stateDir, "freeze-dir.txt"), boundary);
        for (const filePath of [
            join(home, "project-sibling", "app.ts"),
            join(home, "outside.ts"),
        ]) {
            const hook = output({tool_input: {file_path: filePath}}) as {
                hookSpecificOutput?: {hookEventName?: string; permissionDecision?: string};
            };
            expect(hook.hookSpecificOutput?.hookEventName).toBe("PreToolUse");
            expect(hook.hookSpecificOutput?.permissionDecision).toBe("deny");
            expect(denyReason({tool_input: {file_path: filePath}})).toContain("outside the frozen boundary");
        }
    });

    test("state file outside the boundary is denied without a Write/Edit exception", () => {
        const stateDir = join(home, ".parax");
        mkdirSync(stateDir, {recursive: true});
        const stateFile = join(stateDir, "freeze-dir.txt");
        writeFileSync(stateFile, boundary);

        const hook = output({tool_input: {file_path: stateFile}}) as {
            hookSpecificOutput?: {permissionDecision?: string};
        };
        expect(hook.hookSpecificOutput?.permissionDecision).toBe("deny");
        expect(denyReason({tool_input: {file_path: stateFile}})).toContain("outside the frozen boundary");

        const skill = readFileSync(join(ROOT, "skills", "freeze", "SKILL.md"), "utf8");
        expect(skill).toContain(
            "state file follows the same containment rule (normally outside the boundary → DENY)",
        );
        expect(skill).toContain(
            "/freeze and /unfreeze update the state file through Bash, which this Write/Edit hook does not intercept",
        );
        expect(skill).not.toContain("state file itself → PASS");
    });

    test("denies malformed JSON, empty state, relative root, and filesystem root", () => {
        const stateDir = join(home, ".parax");
        mkdirSync(stateDir, {recursive: true});
        const stateFile = join(stateDir, "freeze-dir.txt");
        const malformed = runHook("not-json");
        expect(malformed.status).toBe(0);
        expect(denyReason("not-json")).toContain("malformed");

        writeFileSync(stateFile, "");
        expect(denyReason({tool_input: {file_path: join(boundary, "file")}})).toContain("corrupted");

        writeFileSync(stateFile, "relative-boundary");
        expect(denyReason({tool_input: {file_path: join(boundary, "file")}})).toContain("boundary \"relative-boundary\" is invalid");

        writeFileSync(stateFile, "/");
        expect(denyReason({tool_input: {file_path: join(boundary, "file")}})).toContain("boundary \"/\" is invalid");
    });

    test("frozen state plus missing file_path fails closed", () => {
        mkdirSync(join(home, ".parax"), {recursive: true});
        writeFileSync(join(home, ".parax", "freeze-dir.txt"), boundary);
        const hook = output({}) as {hookSpecificOutput?: {permissionDecision?: string}};
        expect(hook.hookSpecificOutput?.permissionDecision).toBe("deny");
        expect(denyReason({})).toContain("no file_path");
    });
});
