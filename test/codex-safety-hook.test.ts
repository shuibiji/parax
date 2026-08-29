/**
 * @fileoverview 验证 Codex safety Hook 的会话激活、一次性确认和冻结边界
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    freezeStatePath,
    writeFreezeBoundary,
} from "../lib/freeze-policy.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const HOOK = join(ROOT, "hosts", "codex", "hooks", "safety-hook");
const SAFETY_CLI = join(ROOT, "bin", "parax-codex-safety.ts");
const SLUG = "fixture";

let sandbox = UNINITIALIZED_DIR;
let stateRoot = UNINITIALIZED_DIR;

/**
 * 返回当前项目的 Freeze 状态路径
 * @returns Freeze 状态文件路径
 */
function marker(): string {
    return freezeStatePath(SLUG, {
        ...process.env,
        HOME: join(sandbox, "home"),
        PARAX_STATE_ROOT: stateRoot,
    });
}

/**
 * 通过生产写入器发布 Freeze 边界
 * @param boundary 允许编辑的目录
 */
function publishBoundary(boundary: string): void {
    writeFreezeBoundary(SLUG, boundary, sandbox, {
        ...process.env,
        HOME: join(sandbox, "home"),
        PARAX_STATE_ROOT: stateRoot,
    });
}

interface HookResult {
    status: number;
    stdout: string;
    stderr: string;
}

/**
 * 执行 Codex Hook
 * @param input 官方 Hook 事件结构
 * @returns 进程状态和输出
 */
function runHook(input: Record<string, unknown>): HookResult {
    const result = Bun.spawnSync([HOOK], {
        cwd: sandbox,
        env: {
            ...process.env,
            HOME: join(sandbox, "home"),
            PARAX_STATE_ROOT: stateRoot,
            SLUG,
        },
        stdin: Buffer.from(JSON.stringify(input)),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 执行 Codex safety 控制命令
 * @param args 控制命令参数
 * @returns 进程状态和输出
 */
function runSafetyCli(args: readonly string[]): HookResult {
    const result = Bun.spawnSync([process.execPath, SAFETY_CLI, ...args], {
        cwd: sandbox,
        env: {
            ...process.env,
            HOME: join(sandbox, "home"),
            PARAX_STATE_ROOT: stateRoot,
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 解析 Hook 的 JSON 输出
 * @param input 官方 Hook 事件结构
 * @returns Hook 输出对象
 */
function output(input: Record<string, unknown>): Record<string, unknown> {
    const result = runHook(input);
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout || "{}") as Record<string, unknown>;
}

/**
 * 构造 PreToolUse 事件
 * @param sessionId Codex 会话标识
 * @param toolName 工具名称
 * @param command 工具命令
 * @returns Hook 事件
 */
function preTool(sessionId: string, toolName: string, command: string): Record<string, unknown> {
    return {
        session_id: sessionId,
        cwd: sandbox,
        hook_event_name: "PreToolUse",
        tool_name: toolName,
        tool_use_id: `tool-${sessionId}`,
        tool_input: {command},
    };
}

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-codex-safety-hook-"));
    stateRoot = join(sandbox, "state");
    mkdirSync(stateRoot, {recursive: true});
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

describe("Codex safety control CLI", () => {
    test("accepts activation and an exact approval token", () => {
        const enabled = runSafetyCli(["careful-enable"]);
        expect(enabled.status, enabled.stderr).toBe(0);
        expect(enabled.stdout).toContain("activation requested");

        const approved = runSafetyCli(["careful-approve", "a".repeat(64)]);
        expect(approved.status, approved.stderr).toBe(0);
        expect(approved.stdout).toContain("approval requested");
    });

    test("rejects unknown actions extra arguments and malformed tokens", () => {
        for (const args of [
            [],
            ["unknown"],
            ["careful-enable", "extra"],
            ["careful-approve"],
            ["careful-approve", "short"],
            ["careful-approve", "a".repeat(64), "extra"],
        ]) {
            const result = runSafetyCli(args);
            expect(result.status).toBe(2);
            expect(result.stderr).not.toBe("");
        }
    });
});

describe("Codex careful hook", () => {
    test("is inactive until the Skill activation command runs", () => {
        expect(output(preTool("session-a", "Bash", "git reset --hard HEAD~1"))).toEqual({});

        expect(output(preTool(
            "session-a",
            "Bash",
            `bun ${SAFETY_CLI} careful-enable`,
        ))).toEqual({});
        const blocked = output(preTool("session-a", "Bash", "git reset --hard HEAD~1"));
        expect(blocked).toMatchObject({
            decision: "block",
        });
        expect(String(blocked.reason)).toContain("explicit user approval");
        expect(output(preTool("session-b", "Bash", "git reset --hard HEAD~1"))).toEqual({});
    });

    test("allows one exact destructive command after an explicit approval token", () => {
        const command = "git push --force origin feature";
        output(preTool("session-a", "Bash", `bun ${SAFETY_CLI} careful-enable`));
        const blocked = output(preTool("session-a", "Bash", command));
        const token = String(blocked.reason).match(/[a-f0-9]{64}/)?.[0];
        expect(token).toBeTruthy();

        expect(output(preTool(
            "session-a",
            "Bash",
            `bun ${SAFETY_CLI} careful-approve ${"0".repeat(64)}`,
        ))).toMatchObject({decision: "block"});
        expect(output(preTool(
            "session-a",
            "Bash",
            `bun ${SAFETY_CLI} careful-approve ${token}`,
        ))).toEqual({});
        expect(output(preTool("session-a", "Bash", command))).toEqual({});
        expect(output(preTool("session-a", "Bash", command))).toMatchObject({
            decision: "block",
        });
    });

    test("removes session safety state on SessionEnd", () => {
        output(preTool("session-a", "Bash", `bun ${SAFETY_CLI} careful-enable`));
        expect(output({
            session_id: "session-a",
            cwd: sandbox,
            hook_event_name: "SessionEnd",
            reason: "user_exit",
        })).toEqual({});
        expect(output(preTool("session-a", "Bash", "git reset --hard HEAD~1"))).toEqual({});
    });
});

describe("Codex freeze hook", () => {
    test("blocks apply_patch paths outside the configured boundary", () => {
        const boundary = join(sandbox, "src");
        mkdirSync(boundary, {recursive: true});
        publishBoundary(boundary);

        expect(output(preTool(
            "session-a",
            "apply_patch",
            "*** Begin Patch\n*** Update File: src/app.ts\n*** End Patch",
        ))).toEqual({});
        expect(output(preTool(
            "session-a",
            "apply_patch",
            "*** Begin Patch\n*** Update File: README.md\n*** End Patch",
        ))).toMatchObject({
            decision: "block",
        });
    });

    test("checks every apply_patch target and blocks when any path leaves the boundary", () => {
        const boundary = join(sandbox, "src");
        mkdirSync(boundary, {recursive: true});
        publishBoundary(boundary);

        for (const patch of [
            "*** Begin Patch\n*** Add File: src/new.ts\n*** End Patch",
            "*** Begin Patch\n*** Update File: src/app.ts\n*** End Patch",
            "*** Begin Patch\n*** Delete File: src/old.ts\n*** End Patch",
        ]) {
            expect(output(preTool("session-a", "apply_patch", patch))).toEqual({});
        }
        for (const patch of [
            "*** Begin Patch\n*** Add File: README.md\n*** End Patch",
            "*** Begin Patch\n*** Delete File: README.md\n*** End Patch",
            "*** Begin Patch\n*** Update File: src/app.ts\n*** Move to: README.md\n*** End Patch",
            "*** Begin Patch\n*** Update File: src/app.ts\n*** Update File: README.md\n*** End Patch",
        ]) {
            expect(output(preTool("session-a", "apply_patch", patch)))
                .toMatchObject({decision: "block"});
        }
    });

    test("rejects noncanonical active freeze state", () => {
        const boundary = join(sandbox, "src");
        mkdirSync(boundary, {recursive: true});
        const freezeState = marker();
        mkdirSync(join(freezeState, ".."), {recursive: true});
        const mutations = [
            `${boundary}/`,
            `${boundary}\n`,
            `${boundary}/\n\n`,
            `${sandbox}/other/../src/\n`,
        ];
        const accepted: number[] = [];
        for (const [index, content] of mutations.entries()) {
            writeFileSync(freezeState, content);
            const result = output(preTool(
                "session-a",
                "apply_patch",
                "*** Begin Patch\n*** Update File: src/app.ts\n*** End Patch",
            ));
            if (!("decision" in result)) {
                accepted.push(index);
            }
        }
        expect(accepted).toEqual([]);
    });

    test("fails closed for empty or unparseable active freeze state", () => {
        const boundary = join(sandbox, "src");
        mkdirSync(boundary, {recursive: true});
        const freezeState = marker();
        mkdirSync(join(freezeState, ".."), {recursive: true});
        writeFileSync(freezeState, "\n");
        expect(output(preTool(
            "session-a",
            "apply_patch",
            "*** Begin Patch\n*** Update File: src/app.ts\n*** End Patch",
        ))).toMatchObject({decision: "block"});

        writeFileSync(freezeState, `${boundary}/\n`);
        expect(output(preTool("session-a", "apply_patch", "malformed patch")))
            .toMatchObject({decision: "block"});
        expect(output(preTool("session-a", "Bash", "printf safe"))).toEqual({});
    });
});
