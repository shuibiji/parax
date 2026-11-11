/**
 * @fileoverview 验证 Codex safety Hook 的会话激活、一次性确认和冻结边界
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {canRevokeReads} from "./helpers/fs-caps.ts";
import {join} from "node:path";

import {
    freezeStatePath,
    writeFreezeBoundary,
} from "../lib/freeze-policy.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const HOOK = join(ROOT, "hosts", "codex", "hooks", "safety-hook");
const SAFETY_CLI = join(ROOT, "bin", "parax-codex-safety.ts");
const FREEZE_CLI = join(ROOT, "bin", "parax-freeze.ts");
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
 * @param overrides 环境覆盖值
 * @returns 进程状态和输出
 */
function runHook(input: unknown, overrides: NodeJS.ProcessEnv = {}): HookResult {
    const result = Bun.spawnSync([HOOK], {
        cwd: sandbox,
        env: {
            ...process.env,
            HOME: join(sandbox, "home"),
            PARAX_STATE_ROOT: stateRoot,
            SLUG,
            PARAX_PROJECT_SLUG: SLUG,
            TMPDIR: sandbox,
            ...overrides,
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
 * @param overrides 环境覆盖值
 * @returns Hook 输出对象
 */
function output(input: unknown, overrides: NodeJS.ProcessEnv = {}): Record<string, unknown> {
    const result = runHook(input, overrides);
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

    test("distinguishes valid empty Bash commands from invalid shared events", () => {
        enable();
        for (const input of [preTool("", "Read", "rm -rf /"),
            {...preTool("", "Bash", ""), tool_input: {command: 42}}, preTool("", "Bash", "")]) {
            expect(output(input)).toEqual({});
        }
        for (const input of ["", null, {}, [], 42, "bad-json", preTool("", "Bash", "rm -rf src")]) {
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
        activateFreeze();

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
        activateFreeze();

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
        activateFreeze();
        const freezeState = marker();
        mkdirSync(join(freezeState, ".."), {recursive: true});
        const mutations = [
            "//\n",
            `${boundary}/`,
            `${boundary}\n`,
            `${boundary}/\n\n`,
            `\uFEFF${boundary}/\n`,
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
        activateFreeze();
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


/**
 * 启用 Freeze 并核对本次原生回执
 * @param sessionId 原生会话编号
 */
function activateFreeze(sessionId = "session-a"): void {
    const result = output(preTool(sessionId, "Bash", `bun "${FREEZE_CLI}" activate`)) as {
        hookSpecificOutput: {hookEventName: string; additionalContext: string};
    };
    expect(result.hookSpecificOutput?.hookEventName).toBe("PreToolUse");
    expect(JSON.parse(result.hookSpecificOutput.additionalContext)).toEqual({
        mode: "freeze", active: true, session_id: sessionId, slug: SLUG, state_root: stateRoot,
    });
}

describe("Codex Freeze session scope", () => {
    test("an old project boundary cannot activate a new session", () => {
        mkdirSync(join(marker(), ".."), {recursive: true});
        writeFileSync(marker(), "corrupt");
        const patch = "*** Begin Patch\n*** Add File: outside\n+value\n*** End Patch";
        expect(output(preTool("new-session", "apply_patch", patch))).toEqual({});
        expect(existsSync(sessionDirectory("new-session"))).toBe(false);
    });

    test("activates idempotently with private bytes and preserves Careful approval state", () => {
        enable();
        const command = "rm -rf src";
        approve(pending(command).token);
        const names = ["careful", "pending.json", "approved"];
        const before = names.map((name) => readFileSync(join(sessionDirectory(), name), "utf8"));
        activateFreeze();
        activateFreeze();
        expect(readFileSync(join(sessionDirectory(), "freeze"), "utf8")).toBe("active\n");
        expect(statSync(sessionDirectory()).mode & 0o777).toBe(0o700);
        expect(statSync(join(sessionDirectory(), "freeze")).mode & 0o777).toBe(0o600);
        expect(names.map((name) => readFileSync(join(sessionDirectory(), name), "utf8"))).toEqual(before);
    });

    test("ignores displayed foreign compound and argument-bearing activation commands", () => {
        for (const command of [`printf 'bun ${FREEZE_CLI} activate'`,
            "bun /foreign/bin/parax-freeze.ts activate", `bun ${FREEZE_CLI} activate && printf ok`,
            `bun ${FREEZE_CLI} activate\nprintf ok`, `bun ${FREEZE_CLI} activate session`,
            'bun "$PARAX_ROOT/bin/parax-freeze.ts" activate', `bun ${FREEZE_CLI} read`]) {
            expect(output(preTool("session-a", "Bash", command))).toEqual({});
            expect(existsSync(join(sessionDirectory(), "freeze"))).toBe(false);
        }
    });

    test("refuses activation with invalid identity context or publication failure", () => {
        const event = preTool("session-a", "Bash", `bun ${FREEZE_CLI} activate`);
        for (const input of [{...event, session_id: ""}, {...event, cwd: undefined},
            {...event, cwd: "relative"}, {...event, cwd: join(sandbox, "missing")}]) {
            expect(output(input)).toHaveProperty("decision", "block");
        }
        expect(output(event, {SLUG: "../wrong"})).toHaveProperty("decision", "block");
        expect(output(event, {PARAX_STATE_ROOT: "relative"})).toHaveProperty("decision", "block");
        mkdirSync(join(sessionDirectory(), "freeze"), {recursive: true});
        expect(output(event)).toHaveProperty("decision", "block");
    });

    test("does not return activation confirmation when the record cannot be read back", () => {
        const preload = join(sandbox, "activation-read-failure.js");
        writeFileSync(preload, `
/**
 * @fileoverview 在会话启用记录的回读阶段报告失败
 */
import {mock} from "bun:test";
import * as fs from "node:fs";
const read = fs.readFileSync;
const record = ${JSON.stringify(join(sessionDirectory(), "freeze"))};
mock.module("node:fs", () => ({
    ...fs,
    /**
     * 只让指定记录的回读失败
     * @param args 文件读取参数
     */
    readFileSync: (...args) => {
        if (args[0] === record) {
            throw new Error("Injected activation read failure");
        }
        return read(...args);
    },
}));
`);
        const result = Bun.spawnSync([process.execPath, "--preload", preload, `${HOOK}.ts`], {
            cwd: sandbox,
            env: {...process.env, HOME: sandbox, TMPDIR: sandbox, PARAX_STATE_ROOT: stateRoot, SLUG},
            stdin: Buffer.from(JSON.stringify(preTool("session-a", "Bash", `bun ${FREEZE_CLI} activate`))),
            stdout: "pipe", stderr: "pipe",
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const parsed = JSON.parse(result.stdout.toString());
        expect(parsed.decision).toBe("block");
        expect(parsed.reason).toContain("Injected activation read failure");
        expect(parsed).not.toHaveProperty("hookSpecificOutput");
        expect(readFileSync(join(sessionDirectory(), "freeze"), "utf8")).toBe("active\n");
    });

    test("rejects corrupt nonfile and symlink activation records", () => {
        mkdirSync(sessionDirectory(), {recursive: true});
        const record = join(sessionDirectory(), "freeze");
        const patch = "*** Begin Patch\n*** Add File: outside\n+value\n*** End Patch";
        for (const value of ["", "active", "inactive\n"]) {
            writeFileSync(record, value);
            expect(output(preTool("session-a", "apply_patch", patch))).toHaveProperty("decision", "block");
        }
        rmSync(record);
        mkdirSync(record);
        expect(output(preTool("session-a", "apply_patch", patch))).toHaveProperty("decision", "block");
        rmSync(record, {recursive: true});
        const foreign = join(sandbox, "foreign");
        writeFileSync(foreign, "active\n");
        symlinkSync(foreign, record);
        expect(output(preTool("session-a", "apply_patch", patch))).toHaveProperty("decision", "block");
    });

    test.skipIf(!canRevokeReads())("rejects unreadable activation records", () => {
        activateFreeze();
        const record = join(sessionDirectory(), "freeze");
        const patch = "*** Begin Patch\n*** Add File: outside\n+value\n*** End Patch";
        chmodSync(record, 0);
        try {
            expect(() => readFileSync(record)).toThrow();
            expect(output(preTool("session-a", "apply_patch", patch))).toHaveProperty("decision", "block");
        } finally {
            chmodSync(record, 0o600);
        }
    });

    test("keeps session scope while reading changed and cleared project boundaries", () => {
        const first = join(sandbox, "first");
        const second = join(sandbox, "second");
        mkdirSync(first); mkdirSync(second);
        activateFreeze(); activateFreeze("session-b");
        const patch = "*** Begin Patch\n*** Add File: first/new\n+value\n*** End Patch";
        publishBoundary(first);
        expect(output(preTool("session-a", "apply_patch", patch))).toEqual({});
        publishBoundary(second);
        expect(output(preTool("session-b", "apply_patch", patch))).toHaveProperty("decision", "block");
        const cleared = Bun.spawnSync([process.execPath, FREEZE_CLI, "clear"], {
            cwd: sandbox, env: {...process.env, HOME: sandbox, SLUG, PARAX_STATE_ROOT: stateRoot},
        });
        expect(cleared.exitCode).toBe(0);
        expect(output(preTool("session-a", "apply_patch", patch))).toEqual({});
        expect(readFileSync(join(sessionDirectory(), "freeze"), "utf8")).toBe("active\n");
        publishBoundary(second);
        expect(output(preTool("session-a", "apply_patch", patch), {SLUG: "other-project"})).toEqual({});
        expect(output({session_id: "session-a", hook_event_name: "SessionEnd"})).toEqual({});
        expect(existsSync(join(sessionDirectory("session-b"), "freeze"))).toBe(true);
        expect(readFileSync(marker(), "utf8")).toBe(`${second}/\n`);
        expect(output(preTool("session-a", "apply_patch", patch))).toEqual({});
    });

    test("checks deleted and moved directory entries separately from content targets", () => {
        const inside = join(sandbox, "inside");
        const outside = join(sandbox, "outside");
        mkdirSync(inside); mkdirSync(outside);
        writeFileSync(join(inside, "file"), "inside");
        writeFileSync(join(outside, "file"), "outside");
        symlinkSync(join(inside, "file"), join(outside, "link"));
        symlinkSync(join(outside, "file"), join(inside, "link"));
        publishBoundary(inside); activateFreeze();
        for (const operation of ["*** Delete File: outside/link", "*** Update File: outside/link\n*** Move to: inside/new"] ) {
            expect(output(preTool("session-a", "apply_patch", `*** Begin Patch\n${operation}\n*** End Patch`))).toHaveProperty("decision", "block");
        }
        expect(output(preTool("session-a", "apply_patch", "*** Begin Patch\n*** Update File: outside/link\n@@\n-inside\n+changed\n*** End Patch"))).toEqual({});
        expect(output(preTool("session-a", "apply_patch", "*** Begin Patch\n*** Delete File: inside/link\n*** End Patch"))).toEqual({});
        expect(output(preTool("session-a", "apply_patch", "*** Begin Patch\n*** Update File: inside/file\n*** Move to: inside/link\n@@\n-inside\n+changed\n*** End Patch"))).toHaveProperty("decision", "block");
        expect(readFileSync(join(outside, "file"), "utf8")).toBe("outside");
    });

    test("checks host-trimmed paths for every file header and move target", () => {
        const inside = join(sandbox, "scope ");
        const outside = join(sandbox, "scope");
        const original = join(inside, "original");
        mkdirSync(inside);
        writeFileSync(outside, "old\n");
        writeFileSync(original, "old\n");
        publishBoundary(inside);
        activateFreeze();
        for (const operation of [
            `*** Add File: ${inside}\n+new`,
            `*** Update File: ${inside}\n@@\n-old\n+new`,
            `*** Delete File: ${inside}`,
            `*** Update File: ${original}\n*** Move to: ${inside}\n@@\n-old\n+new`,
        ]) {
            const result = output(preTool("session-a", "apply_patch", `*** Begin Patch\n${operation}\n*** End Patch`));
            expect(result).toHaveProperty("decision", "block");
            expect(String(result.reason)).toContain(JSON.stringify(outside));
        }
    });

    test("accepts native marker whitespace without trimming update context", () => {
        const inside = join(sandbox, "src");
        mkdirSync(inside);
        publishBoundary(inside);
        activateFreeze();
        for (const patch of [
            "*** Begin Patch \n*** Add File: src/new.txt\n+ok\n*** End Patch",
            "*** Begin Patch\n*** Add File: src/new.txt\n+ok\n*** End Patch ",
            " \n*** Begin Patch\n*** Add File: src/new.txt\n+ok\n*** End Patch\n \t",
            "*** Begin Patch\n  *** Add File: src/new.txt\n+ok\n*** End Patch",
            "*** Begin Patch\n*** Add File: src/one\n+ok\n  *** Add File: src/two\n+ok\n*** End Patch",
            "*** Begin Patch\n*** Delete File: src/one\n  *** Add File: src/two\n+ok\n*** End Patch",
            "*** Begin Patch\n*** Update File: src/file\n@@ \n-old\n+new\n*** End of File \n*** End Patch",
            "*** Begin Patch\n*** Update File: src/file\n@@\n *** Add File: outside\n-old\n+new\n*** End Patch",
        ]) {
            expect(output(preTool("session-a", "apply_patch", patch))).toEqual({});
        }
        const blocked = output(preTool("session-a", "apply_patch",
            " \n*** Begin Patch \n  *** Add File: outside\n+ok\n*** End Patch \n "));
        expect(blocked).toHaveProperty("decision", "block");
        expect(String(blocked.reason)).toContain("outside");
    });

    test("rejects partial target extraction and preserves spaces in patch paths", () => {
        const inside = join(sandbox, "inside");
        mkdirSync(inside); publishBoundary(inside); activateFreeze();
        for (const patch of ["*** Begin Patch\n*** Add File: inside/new\n+ok\n*** Delete File:\n*** End Patch",
            "*** Begin Patch\n*** Add File: inside/new\n+ok\n*** Unknown File: outside\n*** End Patch",
            "*** Begin Patch\n*** Move to: inside/new\n*** End Patch", "not a patch", "*** Begin Patch\n*** End Patch"] ) {
            expect(output(preTool("session-a", "apply_patch", patch))).toHaveProperty("decision", "block");
        }
        const spaced = join(inside, " file name");
        expect(output(preTool("session-a", "apply_patch", `*** Begin Patch\n*** Add File: ${spaced}\n+ok\n*** End Patch`))).toEqual({});
        symlinkSync(join(sandbox, "outside"), spaced);
        expect(output(preTool("session-a", "apply_patch", `*** Begin Patch\n*** Add File: ${spaced}\n+ok\n*** End Patch`))).toHaveProperty("decision", "block");
    });
});

describe("Codex Freeze request context", () => {
    test("switches projects using the event cwd rather than the edit target or process cwd", () => {
        const first = join(sandbox, "project-first");
        const second = join(sandbox, "project-second");
        mkdirSync(first);
        mkdirSync(second);
        writeFileSync(join(second, "package.json"), "{}\n");
        publishBoundary(first);
        writeFreezeBoundary("project-second", second, sandbox, {HOME: sandbox, PARAX_STATE_ROOT: stateRoot});
        activateFreeze();
        const patch = `*** Begin Patch\n*** Add File: ${first}/new.ts\n+text\n*** End Patch`;
        expect(output(preTool("session-a", "apply_patch", patch))).toEqual({});
        expect(output({...preTool("session-a", "apply_patch", patch), cwd: second}, {
            SLUG: undefined, PARAX_PROJECT_SLUG: undefined,
        })).toHaveProperty("decision", "block");
    });

    test("rejects invalid supplied cwd and permits an absent cwd in the unchanged wrapper directory", () => {
        publishBoundary(sandbox);
        activateFreeze();
        const input = preTool("session-a", "apply_patch", "*** Begin Patch\n*** Add File: new.ts\n+text\n*** End Patch");
        for (const cwd of [null, 42, "", "relative"]) {
            const result = output({...input, cwd});
            expect(result).toHaveProperty("decision", "block");
            expect(String(result.reason)).toContain("cwd");
        }
        expect(output({...input, cwd: undefined})).toEqual({});
    });

    test("rejects malformed shared events and missing patch text with an active boundary", () => {
        publishBoundary(sandbox);
        activateFreeze();
        for (const input of [
            {...preTool("session-a", "apply_patch", ""), tool_input: []},
            {...preTool("session-a", "apply_patch", ""), tool_input: {command: 42}},
            {...preTool("session-a", "apply_patch", ""), tool_input: {}},
        ]) {
            expect(output(input)).toHaveProperty("decision", "block");
        }
    });
});
