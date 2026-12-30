/**
 * @fileoverview 验证 Codex safety Hook 的会话激活、一次性确认和冻结边界
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {canRevokeReads} from "./helpers/fs-caps.ts";
import {basename, join} from "node:path";

import {cancelCodexRecovery} from "../lib/recovery/codex-recovery.ts";
import {
    freezeStatePath,
    writeFreezeBoundary,
} from "../lib/safety/freeze.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const WINDOWS = process.platform === "win32";
const HOOK = join(ROOT, "hooks", "codex", "safety-hook");
const SAFETY_CLI = join(ROOT, "bin", "parax-codex-safety.ts");
const FREEZE_CLI = join(ROOT, "bin", "parax-freeze.ts");
const SLUG = "fixture";

let sandbox = UNINITIALIZED_DIR;
let stateRoot = UNINITIALIZED_DIR;

/**
 * 按当前夹具的工作目录设置或清除附加规则
 * @param text 规则原文，空串表示清除
 * @param scope 规则作用域
 */
function patterns(text: string, scope = "--global"): void {
    const result = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-config.ts"), "careful-patterns", text ? "set" : "clear", scope], {
        cwd: sandbox, env: {...process.env, PARAX_STATE_ROOT: stateRoot, PARAX_PROJECT_SLUG: ""}, stdin: Buffer.from(text),
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
}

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
 * @param hook Hook 包装器路径
 * @returns 进程状态和输出
 */
function runHook(input: unknown, overrides: NodeJS.ProcessEnv = {}, hook = HOOK): HookResult {
    const args = WINDOWS ? [process.env.ComSpec!, "/d", "/s", "/c", `""${hook}.cmd""`] : [hook];
    const result = Bun.spawnSync(args, {
        windowsVerbatimArguments: WINDOWS,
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
    return JSON.parse(result.stdout) as Record<string, unknown>;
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
    test("matches absolute control paths with native separators and casing", () => {
        for (const [entry, action, mode] of [[SAFETY_CLI, "careful-enable", "careful"], [FREEZE_CLI, "activate", "freeze"]] as const) {
            const forward = entry.replaceAll("\\", "/");
            for (const [path, accepted] of [
                [forward, true],
                [forward.replace("/bin/", "/bin/../bin/"), true],
                [forward.replace("/bin/", "\\bin/"), WINDOWS],
                [forward.toUpperCase(), WINDOWS],
                [forward.replaceAll("/", "\\"), WINDOWS],
                [forward.replaceAll("/", "\\\\"), WINDOWS],
                [`bin/${basename(entry)}`, false],
            ] as const) {
                const result = output(preTool("session-a", "Bash", `bun "${path}" ${action}`));
                if (accepted) {
                    expect(result, path).toHaveProperty("hookSpecificOutput.hookEventName", "PreToolUse");
                    const receipt = result.hookSpecificOutput as {additionalContext: string};
                    expect(JSON.parse(receipt.additionalContext)).toMatchObject({mode, active: true, session_id: "session-a"});
                } else {
                    expect(result, path).toEqual({});
                }
            }
        }
    });

    test("activates and approves through symlinks to the installed entries", () => {
        const alias = join(sandbox, "linked bin");
        symlinkSync(join(ROOT, "bin"), alias, "junction");
        for (const [entry, action, mode] of [[SAFETY_CLI, "careful-enable", "careful"], [FREEZE_CLI, "activate", "freeze"]] as const) {
            const command = `bun "${join(alias, basename(entry))}" ${action}`;
            const result = output(preTool("session-a", "Bash", command));
            const receipt = result.hookSpecificOutput as {additionalContext: string};
            expect(JSON.parse(receipt.additionalContext)).toMatchObject({mode, active: true, session_id: "session-a"});
        }
        const command = "rm -r src";
        const {token} = pending(command);
        expect(output(preTool("session-a", "Bash", `bun "${join(alias, basename(SAFETY_CLI))}" careful-approve ${token}`))).toEqual({});
        expect(output(preTool("session-a", "Bash", command))).toEqual({});
    });

    test("ignores exact control paths when the installed entries are missing", () => {
        const directory = join(sandbox, "hooks/codex");
        cpSync(join(ROOT, "hooks/codex"), directory, {recursive: true});
        symlinkSync(join(ROOT, "lib"), join(sandbox, "lib"), "junction");
        for (const [entry, action] of [[SAFETY_CLI, "careful-enable"], [FREEZE_CLI, "activate"], [SAFETY_CLI, "careful-approve token"]] as const) {
            const command = `bun "${join(sandbox, "bin", basename(entry))}" ${action}`;
            const result = runHook(preTool("session-a", "Bash", command), {}, join(directory, "safety-hook"));
            expect(result.status, result.stderr).toBe(0);
            expect(JSON.parse(result.stdout)).toEqual({});
        }
        expect(existsSync(sessionDirectory())).toBe(false);
    });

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
            let message = "usage: parax-codex-safety.ts careful-enable | careful-approve <token>";
            if (args[0] === "careful-enable") {
                message = "careful-enable does not accept a token";
            } else if (args[0] === "careful-approve" && args.length <= 2) {
                message = "careful-approve requires the exact approval token";
            }
            expect(result.stderr.trim()).toBe(message);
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
    const entry = WINDOWS ? `"${SAFETY_CLI}"` : SAFETY_CLI;
    const result = output(preTool(sessionId, "Bash", `bun ${entry} careful-enable`)) as {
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
    test("keeps Careful session and approval files private", () => {
        const dir = sessionDirectory();
        mkdirSync(dir, {recursive: true});
        chmodSync(dir, 0o755);
        enable();
        approve(pending("git reset --hard HEAD~1").token);
        if (!WINDOWS) {
            expect(statSync(dir).mode & 0o777).toBe(0o700);
            for (const name of ["careful", "pending.json", "approved"]) {
                expect(statSync(join(dir, name)).mode & 0o777).toBe(0o600);
            }
        }
    });

    test("refuses a linked Careful session directory without touching its target", () => {
        const external = join(sandbox, "external");
        mkdirSync(external);
        chmodSync(external, 0o755);
        mkdirSync(join(stateRoot, "codex-hooks", "sessions"), {recursive: true});
        symlinkSync(external, sessionDirectory(), "junction");
        const result = output(preTool("session-a", "Bash", `bun "${SAFETY_CLI}" careful-enable`));
        expect(result).toMatchObject({decision: "block"});
        expect(readdirSync(external)).toEqual([]);
        if (!WINDOWS) {
            expect(statSync(external).mode & 0o777).toBe(0o755);
        }
    });

    test.each(["approval", "retry"])("refuses a linked Careful session directory on %s", action => {
        const command = "git reset --hard HEAD~1";
        enable();
        const {token} = pending(command);
        if (action === "retry") {
            approve(token);
        }
        const external = join(sandbox, "external");
        renameSync(sessionDirectory(), external);
        symlinkSync(external, sessionDirectory(), "junction");
        const attempt = action === "retry" ? command : `bun "${SAFETY_CLI}" careful-approve ${token}`;
        expect(output(preTool("session-a", "Bash", attempt))).toMatchObject({decision: "block"});
        expect(JSON.parse(readFileSync(join(external, "pending.json"), "utf8"))).toEqual({command, token});
        expect(existsSync(join(external, "approved"))).toBe(action === "retry");
    });

    test.each(["careful", "pending.json", "approved"])("refuses linked Careful state: %s", name => {
        const command = "git reset --hard HEAD~1";
        enable();
        approve(pending(command).token);
        const path = join(sessionDirectory(), name);
        const external = join(sandbox, "external");
        writeFileSync(external, readFileSync(path));
        rmSync(path);
        symlinkSync(external, path, "file");
        expect(output(preTool("session-a", "Bash", command))).toMatchObject({decision: "block"});
    });

    test("confirms activation natively and isolates other sessions", () => {
        expect(output(preTool("session-a", "Bash", "git reset --hard HEAD~1"))).toEqual({});
        enable();
        const blocked = output(preTool("session-a", "Bash", "git reset --hard HEAD~1"));
        expect(blocked).toMatchObject({decision: "block"});
        expect(String(blocked.reason)).toStartWith("[careful] potentially destructive command blocked");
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

    test("accepts the emitted approval command verbatim for a single retry", () => {
        const command = 'psql -c "DROP TABLE users"';
        enable();
        const blocked = output(preTool("session-a", "Bash", command));
        expect(blocked.decision).toBe("block");
        const approval = String(blocked.reason).match(/run (bun .+ careful-approve [\w-]+), then retry/)?.[1];
        const record = JSON.parse(readFileSync(join(sessionDirectory(), "pending.json"), "utf8"));
        expect(approval).toBe(`bun "${SAFETY_CLI.replaceAll("\\", "/")}" careful-approve ${record.token}`);
        expect(output(preTool("session-a", "Bash", approval!))).toEqual({});
        expect(output(preTool("session-a", "Bash", command))).toEqual({});
        expect(output(preTool("session-a", "Bash", command))).toMatchObject({decision: "block"});
    });

    test("allows one exact command after approval and keeps unrelated PASS commands separate", () => {
        const command = "git push --force origin feature";
        enable();
        const record = pending(command);
        expect(output(preTool("session-a", "Bash", `bun "${SAFETY_CLI}" careful-approve wrong-token`)))
            .toEqual({decision: "block", reason: "[careful] approval token does not match the pending command."});
        expect(existsSync(join(sessionDirectory(), "approved"))).toBe(false);
        enable("session-b");
        expect(output(preTool("session-b", "Bash", `bun "${SAFETY_CLI}" careful-approve ${record.token}`)))
            .toEqual({decision: "block", reason: "[careful] approval token does not match the pending command."});
        expect(pending(command)).toEqual(record);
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

    test("cancelling recovery preserves a one-time safety approval in the same session", () => {
        const command = "git push --force origin feature";
        enable();
        approve(pending(command).token);
        const event = {session_id: "session-a", turn_id: "turn-a", cwd: sandbox};
        const env = {...process.env, HOME: sandbox, USERPROFILE: sandbox, PARAX_STATE_ROOT: stateRoot,
            PARAX_SUPERVISED_JOB_ID: undefined};
        const skill = join(sandbox, ".parax/runtimes/codex/codex-skills/parax-review");
        mkdirSync(skill, {recursive: true});
        writeFileSync(join(skill, "SKILL.md"), "# Review\n");
        const hook = join(ROOT, "hooks/codex/recovery-hook");
        const args = WINDOWS ? [process.env.ComSpec!, "/d", "/s", "/c", `""${hook}.cmd""`] : [hook];
        const result = Bun.spawnSync(args, {
            cwd: sandbox, env, windowsVerbatimArguments: WINDOWS,
            stdin: Buffer.from(JSON.stringify({...event, hook_event_name: "UserPromptSubmit", prompt: "$parax-review"})),
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(cancelCodexRecovery("session-a", env).cancelled).toBe(true);
        expect(output(preTool("session-a", "Bash", command))).toEqual({});
        expect(output(preTool("session-a", "Bash", command))).toMatchObject({decision: "block"});
    });

    test("reuses unchanged pending records and reads approval only for the matching command", () => {
        enable();
        const command = "rm -r src";
        const record = pending(command);
        const path = join(sessionDirectory(), "pending.json");
        const inode = statSync(path).ino;
        expect(pending(command)).toEqual(record);
        expect(statSync(path).ino).toBe(inode);
        mkdirSync(join(sessionDirectory(), "approved"));
        expect(output(preTool("session-a", "Bash", "printf ok"))).toEqual({});
    });

    test("does not apply approval to changed command text", () => {
        enable();
        const record = pending("rm -rf src");
        approve(record.token);
        const changed = pending("rm  -rf src");
        expect(changed.token).not.toBe(record.token);
        expect(output(preTool("session-a", "Bash", `bun "${SAFETY_CLI}" careful-approve ${record.token}`)))
            .toEqual({decision: "block", reason: "[careful] approval token does not match the pending command."});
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
        patterns("custom destroy\n");
        enable();
        const command = "custom destroy";
        const record = pending(command);
        approve(record.token);
        patterns("");
        expect(output(preTool("session-a", "Bash", command))).toEqual({});
        expect(existsSync(join(sessionDirectory(), "approved"))).toBe(false);
        expect(existsSync(join(sessionDirectory(), "pending.json"))).toBe(false);
        patterns("custom destroy\n");
        expect(pending(command).token).not.toBe(record.token);
    });

    test("distinguishes valid empty Bash commands from invalid shared events", () => {
        enable();
        for (const input of [preTool("", "Read", "rm -rf /"),
            {...preTool("", "Bash", ""), tool_input: {command: 42}}, preTool("", "Bash", "")]) {
            expect(output(input)).toEqual({});
        }
        for (const [inputs, reason] of [
            [["", "bad-json"], "[parax] Could not parse the native Hook event; safety checks could not run."],
            [[null, {}, [], 42], "[parax] Hook event cannot be identified; safety checks could not run."],
            [[{...preTool("session-a", "Bash", ""), tool_input: []}], "[parax] Hook tool input has an invalid shape."],
            [[preTool("", "Bash", "rm -rf src")], "[parax] Codex safety Hook failed: current session identity is unavailable"],
        ] as const) {
            for (const input of inputs) {
                expect(output(input)).toEqual({decision: "block", reason});
            }
        }
    });

    test("records a check failure honestly when the exact command is available", () => {
        enable();
        mkdirSync(join(stateRoot, "parax.db"));
        const command = "custom command";
        const result = output(preTool("session-a", "Bash", command));
        expect(result).toMatchObject({decision: "block"});
        expect(String(result.reason)).toStartWith("[careful] Safety checks could not complete:");
        expect(JSON.parse(readFileSync(join(sessionDirectory(), "pending.json"), "utf8")).command)
            .toBe(command);
    });

    test("reports state failures instead of activation or approval success", () => {
        mkdirSync(sessionDirectory(), {recursive: true});
        mkdirSync(join(sessionDirectory(), "careful"));
        const enabled = output(preTool("session-a", "Bash", `bun "${SAFETY_CLI}" careful-enable`));
        expect(enabled.decision).toBe("block");
        expect(enabled.reason).toStartWith("[parax] Codex safety Hook failed:");
        rmSync(join(sessionDirectory(), "careful"), {recursive: true});
        enable();
        writeFileSync(join(sessionDirectory(), "pending.json"), "not-json");
        const result = output(preTool("session-a", "Bash", `bun "${SAFETY_CLI}" careful-approve token`));
        expect(result.decision).toBe("block");
        expect(result.reason).toStartWith("[parax] Codex safety Hook failed: JSON Parse error:");
        expect(existsSync(join(sessionDirectory(), "approved"))).toBe(false);
    });

    test("uses HOME for Careful and cleans only the current session with an empty state root", () => {
        const env = {PARAX_STATE_ROOT: ""};
        const root = join(sandbox, "home/.parax");
        const sessions = join(root, "codex-hooks/sessions");
        const current = join(sessions, "session-a");
        for (const id of ["a", "b"]) {
            const event = preTool(id, "Bash", `bun "${SAFETY_CLI}" careful-enable`);
            expect(output(event, env)).toHaveProperty("hookSpecificOutput.additionalContext");
            expect(readFileSync(join(sessions, `session-${id}`, "careful"), "utf8")).toBe("active\n");
        }
        const command = preTool("a", "Bash", "rm -rf src");
        expect(output(command, env)).toMatchObject({decision: "block"});
        const {token} = JSON.parse(readFileSync(join(current, "pending.json"), "utf8"));
        expect(output(preTool("a", "Bash", `bun "${SAFETY_CLI}" careful-approve ${token}`), env)).toEqual({});
        expect(output(command, env)).toEqual({});
        const boundary = writeFreezeBoundary(SLUG, sandbox, sandbox, {PARAX_STATE_ROOT: root});
        expect(output({session_id: "a", hook_event_name: "SessionEnd"}, env)).toEqual({});
        expect(existsSync(current)).toBe(false);
        expect(existsSync(join(sessions, "session-b/careful"))).toBe(true);
        expect(readFileSync(boundary.path, "utf8")).toBe(`${sandbox}/\n`);
    });

    test("rejects relative state roots for Careful and session cleanup", () => {
        enable();
        for (const root of ["state", "   "]) {
            const env = {PARAX_STATE_ROOT: root};
            for (const command of [`bun ${SAFETY_CLI} careful-enable`, "pwd"]) {
                expect(output(preTool("session-a", "Bash", command), env)).toEqual({
                    decision: "block", reason: "[parax] Codex safety Hook failed: ParaX state root must be absolute",
                });
            }
            const end = runHook({session_id: "session-a", hook_event_name: "SessionEnd"}, env);
            expect(end.status).toBe(1);
            expect(end.stderr).toContain("ParaX state root must be absolute");
            expect(existsSync(join(sessionDirectory(), "careful"))).toBe(true);
        }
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

    test("reports startup and runtime failures on stderr with exit two", () => {
        const event = preTool("session-a", "Bash", "printf ok");
        const missing = runHook(event, {PATH: sandbox, BUN_INSTALL: "", USERPROFILE: sandbox});
        expect(missing.status).toBe(2);
        expect(missing.stdout).toBe("");
        expect(missing.stderr).toContain("[parax] Codex safety checks could not run");
        const preload = join(sandbox, "failure.ts");
        writeFileSync(preload, 'console.error("runtime failure"); process.exit(1);');
        const failed = runHook(event, {BUN_OPTIONS: `--preload=${preload}`});
        expect(failed.status).toBe(2);
        expect(failed.stdout).toBe("");
        expect(failed.stderr).toContain("runtime failure");
    });

    test("uses the hook working directory for an empty or non-string Careful cwd", () => {
        enable();
        patterns("custom command\n", "--project");
        for (const cwd of [42, ""]) {
            const result = output({...preTool("session-a", "Bash", "custom command"), cwd}, {PARAX_PROJECT_SLUG: ""});
            expect(result.decision).toBe("block");
            expect(String(result.reason)).toContain("Custom rule matched: custom command");
        }
    });

    test("does not claim cleanup when the session identity is unavailable", () => {
        const result = runHook({hook_event_name: "SessionEnd"});
        expect(result.status).toBe(1);
        expect(result.stdout).toBe("");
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
            "*** Begin Patch\n*** Update File: README.md\n*** End Patch",
        ))).toMatchObject({
            decision: "block", reason: `[freeze] Target "README.md" is outside the frozen boundary ${JSON.stringify(`${boundary}/`)}.`,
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
                .toEqual({decision: "block", reason: `[freeze] Target "README.md" is outside the frozen boundary ${JSON.stringify(`${boundary}/`)}.`});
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
        for (const content of mutations) {
            writeFileSync(freezeState, content);
            const result = output(preTool(
                "session-a",
                "apply_patch",
                "*** Begin Patch\n*** Update File: src/app.ts\n*** End Patch",
            ));
            expect(result).toEqual({decision: "block", reason: "[parax] Codex safety Hook failed: Freeze state contains a non-canonical boundary"});
        }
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
        ))).toEqual({decision: "block", reason: "[parax] Codex safety Hook failed: Freeze state contains a non-canonical boundary"});

        writeFileSync(freezeState, `${boundary}/\n`);
        expect(output(preTool("session-a", "apply_patch", "malformed patch")))
            .toEqual({decision: "block", reason: "[parax] Codex safety Hook failed: Freeze cannot determine all apply_patch targets"});
        expect(output(preTool("session-a", "Bash", "printf out > README.md"))).toEqual({});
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
    test.each(["activate", "apply_patch"])("blocks %s through a linked Freeze session directory", action => {
        const external = join(sandbox, "external");
        mkdirSync(external);
        chmodSync(external, 0o755);
        mkdirSync(join(stateRoot, "codex-hooks", "sessions"), {recursive: true});
        symlinkSync(external, sessionDirectory(), "junction");
        const event = action === "activate"
            ? preTool("session-a", "Bash", `bun "${FREEZE_CLI}" activate`)
            : preTool("session-a", "apply_patch", "*** Begin Patch\n*** Add File: outside\n+value\n*** End Patch");
        expect(output(event)).toMatchObject({decision: "block", reason: expect.stringContaining("symbolic link")});
        expect(readdirSync(external)).toEqual([]);
        if (!WINDOWS) {
            expect(statSync(external).mode & 0o777).toBe(0o755);
        }
    });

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
        for (const [input, cause] of [[{...event, session_id: ""}, "current session identity is unavailable"],
            [{...event, cwd: undefined}, "Freeze activation requires the native request cwd"],
            [{...event, cwd: "relative"}, "Freeze activation requires the native request cwd"],
            [{...event, cwd: join(sandbox, "missing")}, "ENOENT"],
        ] as const) {
            expect(output(input)).toEqual({decision: "block",
                reason: expect.stringContaining(`[parax] Codex safety Hook failed: ${cause}`),
            });
        }
        expect(output(event, {SLUG: "../wrong"})).toEqual({decision: "block",
            reason: "[parax] Codex safety Hook failed: invalid project slug: ../wrong",
        });
        for (const root of ["relative", "   "]) {
            expect(output(event, {PARAX_STATE_ROOT: root})).toEqual({
                decision: "block", reason: "[parax] Codex safety Hook failed: ParaX state root must be absolute",
            });
        }
        mkdirSync(join(sessionDirectory(), "freeze"), {recursive: true});
        expect(output(event)).toEqual({decision: "block",
            reason: expect.stringContaining("[parax] Codex safety Hook failed: EISDIR"),
        });
    });

    test("rejects corrupt nonfile and symlink activation records", () => {
        mkdirSync(sessionDirectory(), {recursive: true});
        const record = join(sessionDirectory(), "freeze");
        const patch = "*** Begin Patch\n*** Add File: outside\n+value\n*** End Patch";
        for (const value of ["", "active", "inactive\n"]) {
            writeFileSync(record, value);
            expect(output(preTool("session-a", "apply_patch", patch))).toEqual({
                decision: "block", reason: "[parax] Codex safety Hook failed: Freeze session activation record is invalid",
            });
        }
        rmSync(record);
        mkdirSync(record);
        expect(output(preTool("session-a", "apply_patch", patch))).toEqual({
                decision: "block", reason: "[parax] Codex safety Hook failed: Freeze session activation record is invalid",
            });
        rmSync(record, {recursive: true});
        const foreign = join(sandbox, "foreign");
        writeFileSync(foreign, "active\n");
        symlinkSync(foreign, record);
        expect(output(preTool("session-a", "apply_patch", patch))).toEqual({
                decision: "block", reason: "[parax] Codex safety Hook failed: Freeze session activation record is invalid",
            });
    });

    test.skipIf(!canRevokeReads())("rejects unreadable activation records", () => {
        activateFreeze();
        const record = join(sessionDirectory(), "freeze");
        const patch = "*** Begin Patch\n*** Add File: outside\n+value\n*** End Patch";
        chmodSync(record, 0);
        try {
            expect(output(preTool("session-a", "apply_patch", patch))).toMatchObject({decision: "block",
                reason: expect.stringContaining("[parax] Codex safety Hook failed: EACCES"),
            });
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
        expect(output(preTool("session-b", "apply_patch", patch))).toEqual({decision: "block",
            reason: `[freeze] Target "first/new" is outside the frozen boundary ${JSON.stringify(`${second}/`)}.`,
        });
        const cleared = Bun.spawnSync([process.execPath, FREEZE_CLI, "clear"], {
            cwd: sandbox, env: {...process.env, HOME: sandbox, SLUG, PARAX_STATE_ROOT: stateRoot},
        });
        expect(cleared.exitCode).toBe(0);
        expect(existsSync(marker())).toBe(false);
        expect(output(preTool("session-b", "apply_patch", patch))).toEqual({});
        expect(readFileSync(join(sessionDirectory(), "freeze"), "utf8")).toBe("active\n");
        publishBoundary(second);
        expect(output(preTool("session-a", "apply_patch", patch))).toEqual({decision: "block",
            reason: `[freeze] Target "first/new" is outside the frozen boundary ${JSON.stringify(`${second}/`)}.`,
        });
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
            expect(output(preTool("session-a", "apply_patch", `*** Begin Patch\n${operation}\n*** End Patch`))).toEqual({
                decision: "block", reason: `[freeze] Target "outside/link" is outside the frozen boundary ${JSON.stringify(`${inside}/`)}.`,
            });
        }
        expect(output(preTool("session-a", "apply_patch", "*** Begin Patch\n*** Update File: outside/link\n@@\n-inside\n+changed\n*** End Patch"))).toEqual({});
        expect(output(preTool("session-a", "apply_patch", "*** Begin Patch\n*** Delete File: inside/link\n*** End Patch"))).toEqual({});
        expect(output(preTool("session-a", "apply_patch", "*** Begin Patch\n*** Update File: inside/file\n*** Move to: inside/link\n@@\n-inside\n+changed\n*** End Patch"))).toEqual({
            decision: "block", reason: `[freeze] Target "inside/link" is outside the frozen boundary ${JSON.stringify(`${inside}/`)}.`,
        });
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
            expect(result).toEqual({decision: "block",
                reason: `[freeze] Target ${JSON.stringify(outside)} is outside the frozen boundary ${JSON.stringify(`${inside}/`)}.`,
            });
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
        expect(blocked).toEqual({decision: "block", reason: `[freeze] Target "outside" is outside the frozen boundary ${JSON.stringify(`${inside}/`)}.`});
    });

    test("checks indented file and move headers in their native positions", () => {
        const inside = join(sandbox, "inside");
        mkdirSync(inside);
        publishBoundary(inside);
        activateFreeze();
        for (const headers of [
            ["*** Update File: inside/missing", "*** End of File", "  *** Add File: other/missing"],
            ["*** Update File: inside/missing", "  *** Move to: other/missing"],
        ]) {
            const event = preTool("session-a", "apply_patch", ["*** Begin Patch", ...headers, "*** End Patch"].join("\n"));
            expect(output(event)).toEqual({decision: "block",
                reason: `[freeze] Target "other/missing" is outside the frozen boundary ${JSON.stringify(`${inside}/`)}.`,
            });
        }
    });

    test("rejects partial target extraction and preserves spaces in patch paths", () => {
        const inside = join(sandbox, "inside");
        mkdirSync(inside); publishBoundary(inside); activateFreeze();
        for (const patch of ["*** Begin Patch\n*** Add File: inside/new\n+ok\n*** Delete File:\n*** End Patch",
            "*** Begin Patch\n*** Add File: inside/new\n+ok\n*** Unknown File: outside\n*** End Patch",
            "*** Begin Patch\n*** Move to: inside/new\n*** End Patch", "*** Begin Patch\n*** End Patch"]) {
            const cause = patch === "*** Begin Patch\n*** End Patch" ? "Freeze apply_patch has no editing target"
                : "Freeze cannot determine all apply_patch targets";
            expect(output(preTool("session-a", "apply_patch", patch)))
                .toEqual({decision: "block", reason: `[parax] Codex safety Hook failed: ${cause}`});
        }
        const spaced = join(inside, " file name");
        expect(output(preTool("session-a", "apply_patch", `*** Begin Patch\n*** Add File: ${spaced}\n+ok\n*** End Patch`))).toEqual({});
        symlinkSync(join(sandbox, "outside"), spaced);
        expect(output(preTool("session-a", "apply_patch", `*** Begin Patch\n*** Add File: ${spaced}\n+ok\n*** End Patch`))).toEqual({
            decision: "block", reason: expect.stringContaining("[parax] Codex safety Hook failed: ENOENT"),
        });
    });
});

describe("Codex Freeze request context", () => {
    test.each([undefined, ""])("confirms the HOME boundary when the system user directory differs and the root is %j", (root) => {
        const preload = join(sandbox, "system-home.ts");
        writeFileSync(preload, `import {mock} from "bun:test";
import * as os from "node:os";
mock.module("node:os", () => ({...os, homedir: () => process.env.USERPROFILE}));`);
        const env = {PARAX_STATE_ROOT: root, USERPROFILE: sandbox, BUN_OPTIONS: `--preload=${preload}`};
        const result = output(preTool("session-a", "Bash", `bun "${FREEZE_CLI}" activate`), env);
        const receipt = JSON.parse((result.hookSpecificOutput as {additionalContext: string}).additionalContext);
        const home = join(sandbox, "home");
        expect(receipt.state_root).toBe(join(home, ".parax"));
        expect(readFileSync(join(home, ".parax/codex-hooks/sessions/session-session-a/freeze"), "utf8")).toBe("active\n");
        writeFreezeBoundary(SLUG, home, sandbox, {HOME: home});
        const patch = "*** Begin Patch\n*** Add File: outside\n+text\n*** End Patch";
        expect(output(preTool("session-a", "apply_patch", patch), env)).toMatchObject({decision: "block",
            reason: `[freeze] Target "outside" is outside the frozen boundary ${JSON.stringify(`${home}/`)}.`,
        });
    });

    test("rejects a fallback identity before issuing the activation receipt", () => {
        const cwd = join(sandbox, "项目");
        mkdirSync(cwd);
        const event = {...preTool("session-a", "Bash", `bun "${FREEZE_CLI}" activate`), cwd};
        expect(output(event, {SLUG: undefined, PARAX_PROJECT_SLUG: undefined})).toEqual({
            decision: "block", reason: "[parax] Codex safety Hook failed: Freeze cannot identify the current project",
        });
        expect(existsSync(sessionDirectory())).toBe(false);
    });

    test("switches projects using the event cwd rather than the edit target or process cwd", () => {
        const first = join(sandbox, "project-first");
        const second = join(sandbox, "project-second");
        mkdirSync(first);
        mkdirSync(second);
        writeFileSync(join(second, "package.json"), "{}\n");
        writeFileSync(join(first, "package.json"), "{}\n");
        writeFreezeBoundary("project-first", first, sandbox, {HOME: sandbox, PARAX_STATE_ROOT: stateRoot});
        writeFreezeBoundary("project-second", second, sandbox, {HOME: sandbox, PARAX_STATE_ROOT: stateRoot});
        const env = {SLUG: undefined, PARAX_PROJECT_SLUG: undefined};
        const activation = output({...preTool("session-a", "Bash", `bun "${FREEZE_CLI}" activate`), cwd: second}, env);
        expect(JSON.parse((activation.hookSpecificOutput as {additionalContext: string}).additionalContext))
            .toMatchObject({mode: "freeze", active: true, slug: "project-second"});
        expect(existsSync(join(stateRoot, "slug-cache"))).toBe(false);
        const patch = `*** Begin Patch\n*** Add File: ${first}/new.ts\n+text\n*** End Patch`;
        expect(output({...preTool("session-a", "apply_patch", patch), cwd: first}, env)).toEqual({});
        expect(output({...preTool("session-a", "apply_patch", patch), cwd: second}, env)).toEqual({decision: "block",
            reason: `[freeze] Target ${JSON.stringify(`${first}/new.ts`)} is outside the frozen boundary ${JSON.stringify(`${second}/`)}.`,
        });
        expect(existsSync(join(stateRoot, "slug-cache"))).toBe(false);
    });

    test("rejects invalid supplied cwd and permits an absent cwd in the unchanged wrapper directory", () => {
        publishBoundary(sandbox);
        activateFreeze();
        const input = preTool("session-a", "apply_patch", "*** Begin Patch\n*** Add File: new.ts\n+text\n*** End Patch");
        for (const cwd of [null, 42, "", "relative"]) {
            const result = output({...input, cwd});
            expect(result).toEqual({decision: "block", reason: "[parax] Codex safety Hook failed: Freeze request cwd must be absolute"});
        }
        expect(output({...input, cwd: undefined})).toEqual({});
        const outside = preTool("session-a", "apply_patch", "*** Begin Patch\n*** Add File: ../outside.ts\n+text\n*** End Patch");
        expect(output({...outside, cwd: undefined})).toEqual({decision: "block",
            reason: `[freeze] Target "../outside.ts" is outside the frozen boundary ${JSON.stringify(`${sandbox}/`)}.`,
        });
    });

    test("rejects malformed shared events and missing patch text with an active boundary", () => {
        publishBoundary(sandbox);
        activateFreeze();
        const event = preTool("session-a", "apply_patch", "");
        expect(output({...event, tool_input: []})).toEqual({decision: "block",
            reason: "[parax] Hook tool input has an invalid shape.",
        });
        for (const tool_input of [{command: 42}, {}]) {
            expect(output({...event, tool_input})).toEqual({decision: "block",
                reason: "[parax] Codex safety Hook failed: Freeze cannot determine all apply_patch targets",
            });
        }
    });
});
