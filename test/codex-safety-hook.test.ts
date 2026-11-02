/**
 * @fileoverview 验证 Codex safety Hook 的会话激活、一次性确认和冻结边界
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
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
function runHook(input: unknown): HookResult {
    const result = Bun.spawnSync([HOOK], {
        cwd: sandbox,
        env: {
            ...process.env,
            HOME: join(sandbox, "home"),
            PARAX_STATE_ROOT: stateRoot,
            SLUG,
            PARAX_PROJECT_SLUG: SLUG,
            TMPDIR: sandbox,
        },
        stdin: Buffer.from(typeof input === "string" ? input : JSON.stringify(input)),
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
function output(input: unknown): Record<string, unknown> {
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

        const approved = runSafetyCli(["careful-approve", "pending-request-token"]);
        expect(approved.status, approved.stderr).toBe(0);
        expect(approved.stdout).toContain("approval requested");
    });

    test("rejects unknown actions extra arguments and malformed tokens", () => {
        for (const args of [
            [],
            ["unknown"],
            ["careful-enable", "extra"],
            ["careful-approve"],
            ["careful-approve", "invalid;token"],
            ["careful-approve", "pending-request-token", "extra"],
        ]) {
            const result = runSafetyCli(args);
            expect(result.status).toBe(2);
            expect(result.stderr).not.toBe("");
        }
    });
});

/**
 * 返回夹具会话的状态目录
 * @param sessionId 会话编号
 */
function sessionDirectory(sessionId = "session-a"): string {
    return join(stateRoot, "codex-hooks", "sessions", `session-${encodeURIComponent(sessionId)}`);
}

/**
 * 启用会话并核对原生确认
 * @param sessionId 会话编号
 */
function enable(sessionId = "session-a"): void {
    const result = output(preTool(sessionId, "Bash", `bun ${SAFETY_CLI} careful-enable`)) as {
        hookSpecificOutput: {hookEventName: string; additionalContext: string};
    };
    expect(result.hookSpecificOutput.hookEventName).toBe("PreToolUse");
    expect(JSON.parse(result.hookSpecificOutput.additionalContext)).toEqual({
        mode: "careful", active: true, session_id: sessionId,
    });
}

/**
 * 获取当前待批准记录并核对阻止输出
 * @param command 待检查命令
 */
function pending(command: string): {command: string; token: string} {
    const blocked = output(preTool("session-a", "Bash", command));
    expect(blocked).toMatchObject({decision: "block"});
    expect(String(blocked.reason)).toContain(command);
    const record = JSON.parse(readFileSync(join(sessionDirectory(), "pending.json"), "utf8"));
    expect(record.command).toBe(command);
    expect(typeof record.token).toBe("string");
    expect(record.token.length).toBeGreaterThan(0);
    expect(String(blocked.reason)).toContain(record.token);
    return record;
}

/**
 * 提交当前待批准记录的 token
 * @param token 待批准记录的 token
 */
function approve(token: string): void {
    expect(output(preTool("session-a", "Bash", `bun "${SAFETY_CLI}" careful-approve ${token}`))).toEqual({});
}

describe("Codex careful hook", () => {
    test("confirms activation natively and isolates other sessions", () => {
        expect(output(preTool("session-a", "Bash", "git reset --hard HEAD~1"))).toEqual({});
        enable();
        const blocked = output(preTool("session-a", "Bash", "git reset --hard HEAD~1"));
        expect(blocked).toMatchObject({decision: "block"});
        expect(String(blocked.reason)).toContain("explicit user approval");
        expect(output(preTool("session-b", "Bash", "git reset --hard HEAD~1"))).toEqual({});
    });

    test("does not activate from displayed, foreign or compound control text", () => {
        for (const command of [
            `printf 'bun ${SAFETY_CLI} careful-enable'`,
            "bun /other/bin/parax-codex-safety.ts careful-enable",
            `printf ok; bun ${SAFETY_CLI} careful-enable`,
            `bun ${SAFETY_CLI} careful-enable && rm -rf src`,
            `bun ${SAFETY_CLI} careful-enable\nprintf ok`,
        ]) {
            expect(output(preTool("session-a", "Bash", command))).toEqual({});
            expect(existsSync(sessionDirectory())).toBe(false);
        }
        enable();
        expect(output(preTool("session-a", "Bash", `rm -rf src; bun ${SAFETY_CLI} careful-enable`)))
            .toMatchObject({decision: "block"});
    });

    test("allows one exact command after approval and keeps unrelated PASS commands separate", () => {
        const command = "git push --force origin feature";
        enable();
        const record = pending(command);
        expect(output(preTool("session-a", "Bash", `bun ${SAFETY_CLI} careful-approve wrong-token`)))
            .toMatchObject({decision: "block"});
        expect(existsSync(join(sessionDirectory(), "approved"))).toBe(false);
        expect(output(preTool("session-a", "Bash", `printf ok; bun ${SAFETY_CLI} careful-approve ${record.token}`)))
            .toEqual({});
        expect(existsSync(join(sessionDirectory(), "approved"))).toBe(false);
        approve(record.token);
        enable();
        expect(output(preTool("session-a", "Bash", "printf ordinary"))).toEqual({});
        expect(existsSync(join(sessionDirectory(), "approved"))).toBe(true);
        expect(output(preTool("session-a", "Bash", command))).toEqual({});
        expect(existsSync(join(sessionDirectory(), "approved"))).toBe(false);
        expect(existsSync(join(sessionDirectory(), "pending.json"))).toBe(false);
        expect(pending(command).token).not.toBe(record.token);
    });

    test("consumes an approval only once when both requests have already read it", async () => {
        enable();
        const command = "rm -rf src";
        approve(pending(command).token);
        const barrier = join(sandbox, "readers");
        mkdirSync(barrier);
        const preload = join(sandbox, "approval-readers.js");
        writeFileSync(preload, `
/**
 * @fileoverview 让两个 Hook 在读完同一批准后再继续消费
 */
import {mock} from "bun:test";
import * as fs from "node:fs";
const originalRead = fs.readFileSync;
const directory = ${JSON.stringify(barrier)};
const approved = ${JSON.stringify(join(sessionDirectory(), "approved"))};
mock.module("node:fs", () => ({
    ...fs,
    /**
     * 同步两个请求已经读取批准的时刻
     * @param args 文件读取参数
     */
    readFileSync: (...args) => {
        const value = originalRead(...args);
        if (args[0] === approved) {
            fs.writeFileSync(directory + "/" + process.pid, "ready");
            const deadline = Date.now() + 3000;
            while (fs.readdirSync(directory).length < 2) {
                if (Date.now() > deadline) {
                    throw new Error("Both approval readers did not arrive");
                }
                Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
            }
        }
        return value;
    },
}));
`);
        const requests = [0, 1].map(() => Bun.spawn([process.execPath, "--preload", preload, `${HOOK}.ts`], {
            cwd: sandbox,
            env: {...process.env, HOME: sandbox, TMPDIR: sandbox, PARAX_STATE_ROOT: stateRoot},
            stdin: Buffer.from(JSON.stringify(preTool("session-a", "Bash", command))),
            stdout: "pipe",
            stderr: "pipe",
        }));
        const results = await Promise.all(requests.map(async (request) => {
            const [status, stdout, stderr] = await Promise.all([
                request.exited, new Response(request.stdout).text(), new Response(request.stderr).text(),
            ]);
            expect(status, stderr).toBe(0);
            return JSON.parse(stdout) as Record<string, unknown>;
        }));
        expect(readdirSync(barrier)).toHaveLength(2);
        expect(results.filter((result) => Object.keys(result).length === 0)).toHaveLength(1);
        expect(results.filter((result) => result.decision === "block")).toHaveLength(1);
    });

    test("does not apply approval to changed command text", () => {
        enable();
        const record = pending("rm -rf src");
        approve(record.token);
        const changed = pending("rm  -rf src");
        expect(changed.token).not.toBe(record.token);
        expect(output(preTool("session-a", "Bash", `bun ${SAFETY_CLI} careful-approve ${record.token}`)))
            .toMatchObject({decision: "block"});
    });

    test("refuses HIGH without issuing an approvable retry", () => {
        enable();
        const blocked = output(preTool("session-a", "Bash", "rm -rf /"));
        expect(blocked).toMatchObject({decision: "block"});
        expect(String(blocked.reason)).toContain("HIGH");
        expect(String(blocked.reason)).not.toContain("careful-approve");
        expect(existsSync(join(sessionDirectory(), "pending.json"))).toBe(false);
    });

    test("reclassifies approved commands before allowing a retry", () => {
        enable();
        const command = "git push --force origin main";
        approve(pending(command).token);
        for (const args of [["init", "-q", "-b", "main"],
            ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]]) {
            const result = Bun.spawnSync(["git", "-C", sandbox, ...args], {
                cwd: sandbox, env: {...process.env, HOME: sandbox}, stdout: "pipe", stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
        }
        const result = output(preTool("session-a", "Bash", command));
        expect(result).toMatchObject({decision: "block"});
        expect(String(result.reason)).toContain("HIGH");
    });

    test("consumes matching approval when the command becomes PASS", () => {
        const path = join(stateRoot, "careful-patterns.txt");
        writeFileSync(path, "custom destroy\n");
        enable();
        const command = "custom destroy";
        const record = pending(command);
        approve(record.token);
        rmSync(path);
        expect(output(preTool("session-a", "Bash", command))).toEqual({});
        expect(existsSync(join(sessionDirectory(), "approved"))).toBe(false);
        expect(existsSync(join(sessionDirectory(), "pending.json"))).toBe(false);
        writeFileSync(path, "custom destroy\n");
        expect(pending(command).token).not.toBe(record.token);
    });

    test("distinguishes empty or missing commands from malformed input and unknown identity", () => {
        enable();
        for (const input of ["", null, {}, preTool("", "Read", "rm -rf /"),
            {...preTool("", "Bash", ""), tool_input: {command: 42}}, preTool("", "Bash", "")]) {
            expect(output(input)).toEqual({});
        }
        for (const input of ["bad-json", preTool("", "Bash", "rm -rf src")]) {
            const result = output(input);
            expect(result).toMatchObject({decision: "block"});
            expect(String(result.reason)).not.toContain("careful-approve");
        }
    });

    test("records a check failure honestly when the exact command is available", () => {
        enable();
        mkdirSync(join(stateRoot, "careful-patterns.txt"));
        const command = "custom command";
        const result = output(preTool("session-a", "Bash", command));
        expect(result).toMatchObject({decision: "block"});
        expect(String(result.reason)).toContain("could not complete");
        expect(JSON.parse(readFileSync(join(sessionDirectory(), "pending.json"), "utf8")).command)
            .toBe(command);
    });

    test("reports state failures instead of activation or approval success", () => {
        mkdirSync(sessionDirectory(), {recursive: true});
        mkdirSync(join(sessionDirectory(), "careful"));
        expect(output(preTool("session-a", "Bash", `bun ${SAFETY_CLI} careful-enable`)))
            .toMatchObject({decision: "block"});
        rmSync(join(sessionDirectory(), "careful"), {recursive: true});
        enable();
        writeFileSync(join(sessionDirectory(), "pending.json"), "not-json");
        const result = output(preTool("session-a", "Bash", `bun ${SAFETY_CLI} careful-approve token`));
        expect(result).toMatchObject({decision: "block"});
        expect(existsSync(join(sessionDirectory(), "approved"))).toBe(false);
    });

    test("ends only the current session and preserves project Freeze boundaries", () => {
        enable();
        enable("session-b");
        pending("rm -rf src");
        const boundary = join(sandbox, "src");
        mkdirSync(boundary);
        publishBoundary(boundary);
        const before = readFileSync(marker(), "utf8");
        writeFileSync(join(sessionDirectory(), "freeze"), "active\n");
        expect(output({session_id: "session-a", hook_event_name: "SessionEnd"})).toEqual({});
        expect(existsSync(sessionDirectory())).toBe(false);
        expect(existsSync(sessionDirectory("session-b"))).toBe(true);
        expect(readFileSync(marker(), "utf8")).toBe(before);
        expect(output(preTool("session-a", "Bash", "rm -rf src"))).toEqual({});
        expect(readdirSync(join(stateRoot, "codex-hooks", "sessions"))).toHaveLength(1);
    });

    test("does not claim cleanup when the session identity is unavailable", () => {
        const result = runHook({hook_event_name: "SessionEnd"});
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain("cleanup could not be confirmed");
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
