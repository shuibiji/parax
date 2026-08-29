/**
 * @fileoverview 验证 Claude Freeze Hook 的注册、边界和失效保护
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {
    freezeStatePath,
    writeFreezeBoundary,
} from "../lib/freeze-policy.ts";

const ROOT = join(import.meta.dir, "..");
const HOOK = join(ROOT, "hosts", "claude", "hooks", "freeze-hook");
const HOOKS_CONFIG = join(ROOT, "hooks", "hooks.json");
const SLUG = "fixture";

let home = "";
let boundary = "";

/**
 * 返回当前夹具的 Freeze 状态路径
 * @param overrides 环境变量覆盖值
 * @returns 状态文件路径
 */
function marker(overrides: Record<string, string> = {}): string {
    return freezeStatePath(SLUG, {
        ...process.env,
        HOME: home,
        ...overrides,
    });
}

/**
 * 通过生产写入器发布有效 Freeze 边界
 * @param overrides 环境变量覆盖值
 */
function publishBoundary(overrides: Record<string, string> = {}): void {
    writeFreezeBoundary(
        SLUG,
        boundary,
        home,
        {...process.env, HOME: home, ...overrides},
    );
}

/**
 * 执行 Freeze Hook
 * @param input Hook 输入
 * @param overrides 环境变量覆盖值
 * @returns 进程结果
 */
function runHook(
    input: unknown,
    overrides: Record<string, string> = {},
): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync(HOOK, [], {
        input: typeof input === "string" ? input : JSON.stringify(input),
        encoding: "utf8",
        timeout: 5000,
        env: {...process.env, HOME: home, SLUG, ...overrides},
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
    mkdirSync(boundary, {recursive: true});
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

    test("does not apply another project's Freeze state", () => {
        writeFreezeBoundary("other-project", boundary, home, {
            ...process.env,
            HOME: home,
        });
        expect(output({tool_input: {file_path: join(home, "outside.ts")}})).toEqual({});
    });

    test("passes paths inside the frozen boundary and its root", () => {
        publishBoundary();
        expect(output({tool_input: {file_path: join(boundary, "src", "app.ts")}})).toEqual({});
        expect(output({tool_input: {file_path: boundary}})).toEqual({});
    });

    test("denies sibling and outside paths", () => {
        publishBoundary();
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
        publishBoundary();
        const stateFile = marker();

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
            "/freeze and /unfreeze call the TypeScript state command instead of writing the marker through shell text tools",
        );
        expect(skill).not.toContain("update the state file through Bash");
        expect(skill).not.toContain("state file itself → PASS");
    });

    test("rejects noncanonical stored boundary bytes", () => {
        const stateFile = marker();
        mkdirSync(join(stateFile, ".."), {recursive: true});
        const mutations = [
            `${boundary}/`,
            `${boundary}\n`,
            `${boundary}/\n\n`,
            ` ${boundary}/\n`,
            `${boundary}/ \n`,
            `~/project/\n`,
            `${home}/other/../project/\n`,
        ];
        const accepted: number[] = [];
        for (const [index, content] of mutations.entries()) {
            writeFileSync(stateFile, content);
            const result = output({tool_input: {file_path: join(boundary, "file.ts")}});
            if (!("hookSpecificOutput" in result)) {
                accepted.push(index);
            }
        }
        expect(accepted).toEqual([]);
    });

    test("rejects symlink and invalid UTF-8 state before checking the target", () => {
        const stateFile = marker();
        mkdirSync(join(stateFile, ".."), {recursive: true});
        const foreign = join(home, "foreign-freeze.txt");
        writeFileSync(foreign, `${boundary}/\n`);
        symlinkSync(foreign, stateFile);
        expect(denyReason({tool_input: {file_path: join(boundary, "file.ts")}}))
            .toContain("corrupted");

        rmSync(stateFile);
        writeFileSync(stateFile, Buffer.from([0xff, 0x0a]));
        expect(denyReason({tool_input: {file_path: join(boundary, "file.ts")}}))
            .toContain("corrupted");
    });

    test("reads the freeze marker from PARAX_STATE_ROOT", () => {
        const customState = join(home, "custom-state");
        publishBoundary({PARAX_STATE_ROOT: customState});
        const result = runHook(
            {tool_input: {file_path: join(home, "outside.ts")}},
            {PARAX_STATE_ROOT: customState},
        );
        const parsed = JSON.parse(result.stdout) as {
            hookSpecificOutput?: {permissionDecision?: string};
        };
        expect(parsed.hookSpecificOutput?.permissionDecision).toBe("deny");
    });

    test("denies malformed JSON, empty state, relative root, and filesystem root", () => {
        const stateFile = marker();
        mkdirSync(join(stateFile, ".."), {recursive: true});
        const malformed = runHook("not-json");
        expect(malformed.status).toBe(0);
        expect(denyReason("not-json")).toContain("malformed");

        writeFileSync(stateFile, "");
        expect(denyReason({tool_input: {file_path: join(boundary, "file")}})).toContain("corrupted");

        writeFileSync(stateFile, "relative-boundary");
        expect(denyReason({tool_input: {file_path: join(boundary, "file")}}))
            .toContain("corrupted");

        writeFileSync(stateFile, "/");
        expect(denyReason({tool_input: {file_path: join(boundary, "file")}}))
            .toContain("corrupted");
    });

    test("frozen state plus missing file_path fails closed", () => {
        publishBoundary();
        const hook = output({}) as {hookSpecificOutput?: {permissionDecision?: string}};
        expect(hook.hookSpecificOutput?.permissionDecision).toBe("deny");
        expect(denyReason({})).toContain("no file_path");
    });
});
