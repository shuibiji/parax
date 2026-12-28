/**
 * @fileoverview 验证 AGY 原生事件、会话回执、提问回退和单次续跑
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {handleAgyRecoveryHook} from "../lib/recovery/agy-recovery.ts";
import {RECOVERY_PROMPT} from "../lib/recovery/recovery.ts";
import {directiveFor} from "../lib/platform/question-fallback.ts";

const ROOT = join(import.meta.dir, "..");
const WINDOWS = process.platform === "win32";
const HOOKS = join(ROOT, "hooks/agy");
const CAREFUL = join(ROOT, "bin/parax-agy-safety.ts");
const FREEZE = join(ROOT, "bin/parax-freeze.ts");
const ALLOW = {decision: "allow"};
let home: string;
let env: NodeJS.ProcessEnv;
let sessions: string;

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "agy-"));
    env = {...process.env, HOME: home, USERPROFILE: home, TMPDIR: home, TEMP: home, PARAX_STATE_ROOT: undefined, SLUG: "demo"};
    delete env.PARAX_SUPERVISED_JOB_ID;
    sessions = join(home, ".parax/agy-hooks/sessions");
});

afterEach(() => {
    rmSync(home, {recursive: true, force: true});
});

/**
 * 运行安装入口并读取实际的 JSON 输出
 * @param name 包装器名称
 * @param input 原生事件或原始输入
 * @param overrides 本次进程的环境覆盖
 * @param directory 安装的包装器目录
 */
function hook(name: string, input: unknown, overrides: NodeJS.ProcessEnv = {}, directory = HOOKS) {
    const file = join(directory, name);
    const args = WINDOWS ? ["/d", "/s", "/c", `""${file}.cmd""`] : [];
    const result = spawnSync(WINDOWS ? process.env.ComSpec! : file, args, {
        cwd: home, env: {...env, ...overrides}, windowsVerbatimArguments: WINDOWS,
        input: typeof input === "string" ? input : JSON.stringify(input),
    });
    expect(result.status, result.stderr.toString()).toBe(0);
    return JSON.parse(result.stdout.toString());
}

/**
 * 模拟宿主在指定会话执行工具
 * @param name 工具名称
 * @param args 工具参数
 * @param id 当前会话
 */
function pre(name: string, args: unknown, id = "one") {
    return hook(name === "run_command" ? "careful-hook" : "freeze-hook", {
        hookEventName: "PreToolUse", conversationId: id, cwd: home, toolCall: {name, args},
    });
}

/**
 * 执行状态命令并检查退出状态
 * @param args 脚本和参数
 * @param status 预期退出码
 */
function cli(args: string[], status = 0) {
    const result = Bun.spawnSync([process.execPath, ...args], {cwd: home, env, stdout: "pipe", stderr: "pipe"});
    expect(result.exitCode, result.stderr.toString()).toBe(status);
    if (status !== 0) {
        expect(result.stdout.toString()).toBe("");
        return;
    }
    return JSON.parse(result.stdout.toString());
}

/**
 * 将 Hook 改写后的独立命令交给真实 CLI 核对会话
 * @param mode 保护类型
 */
function activate(mode: "careful" | "freeze") {
    const command = mode === "careful" ? `bun "${CAREFUL}" careful-enable` : `bun "${FREEZE}" activate`;
    const result = pre("run_command", {CommandLine: command});
    expect(result).toEqual({decision: "allow", overwrite: {CommandLine: `${command} --confirmed-session one`}});
    const args = WINDOWS ? ["/d", "/s", "/c", `"${result.overwrite.CommandLine}"`] : ["-c", result.overwrite.CommandLine];
    const run = spawnSync(WINDOWS ? process.env.ComSpec! : "/bin/sh", args, {cwd: home, env, windowsVerbatimArguments: WINDOWS});
    expect(run.status, run.stderr.toString()).toBe(0);
    expect(JSON.parse(run.stdout.toString())).toEqual({
        mode, active: true, conversationId: "one",
        ...(mode === "freeze" ? {slug: "demo", state_root: join(home, ".parax")} : {}),
    });
}

describe("AGY native safety", () => {
    test("normalizes the AGY Freeze receipt root", () => {
        env.PARAX_STATE_ROOT = `${home}/sub/../.parax/`;
        activate("freeze");
    });

    test("requires the installed standalone command and matching on-disk session for each receipt", () => {
        expect(cli([CAREFUL, "careful-enable"])).toEqual({requested: true});
        expect(cli([FREEZE, "activate"])).toEqual({requested: true});
        for (const command of [`echo bun ${CAREFUL} careful-enable`, `bun ${FREEZE} activate && true`, "bun other.ts activate"]) {
            expect(pre("run_command", {CommandLine: command})).toEqual(ALLOW);
        }
        if (!WINDOWS) {
            const mixed = CAREFUL.replace("/bin/", "\\bin/");
            expect(pre("run_command", {CommandLine: `bun "${mixed}" careful-enable`})).toEqual(ALLOW);
        }
        expect(existsSync(sessions)).toBe(false);
        activate("careful");
        cli([FREEZE, "activate", "--confirmed-session", "one"], 1);
        cli([CAREFUL, "careful-enable", "--confirmed-session", "two"], 1);
        activate("freeze");
        cli([FREEZE, "activate", "--confirmed-session", "one", "extra"], 1);
        cli([FREEZE, "clear", "--confirmed-session", "one"], 1);
    });

    test("activates both modes through a symlink to the installed bin directory", () => {
        const alias = join(home, "linked bin");
        symlinkSync(join(ROOT, "bin"), alias, "junction");
        for (const command of [`bun "${join(alias, "parax-agy-safety.ts")}" careful-enable`, `bun "${join(alias, "parax-freeze.ts")}" activate`]) {
            expect(pre("run_command", {CommandLine: command})).toEqual({
                decision: "allow", overwrite: {CommandLine: `${command} --confirmed-session one`},
            });
        }
        expect(existsSync(join(sessions, "session-one/careful"))).toBe(true);
        expect(existsSync(join(sessions, "session-one/freeze"))).toBe(true);
    });

    test("ignores exact activation paths when the installed entries are missing", () => {
        const directory = join(home, "hooks/agy");
        cpSync(HOOKS, directory, {recursive: true});
        symlinkSync(join(ROOT, "lib"), join(home, "lib"), "junction");
        for (const entry of ["parax-agy-safety.ts", "parax-freeze.ts"]) {
            const action = entry === "parax-freeze.ts" ? "activate" : "careful-enable";
            const CommandLine = `bun "${join(home, "bin", entry)}" ${action}`;
            expect(hook("careful-hook", {hookEventName: "PreToolUse", conversationId: "one", cwd: home,
                toolCall: {name: "run_command", args: {CommandLine}},
            }, {}, directory)).toEqual(ALLOW);
        }
        expect(existsSync(sessions)).toBe(false);
    });

    test("normalizes the installed entry before activating Careful", () => {
        const command = `bun "${ROOT}/bin/../bin/parax-agy-safety.ts" careful-enable`;
        expect(pre("run_command", {CommandLine: command}).overwrite).toEqual({CommandLine: `${command} --confirmed-session one`});
        expect(pre("run_command", {CommandLine: "rm 2>&1 -rf data"}).decision).toBe("force_ask");
    });

    test("uses the default root for both safety modes with an empty state root", () => {
        env.PARAX_STATE_ROOT = "";
        activate("careful");
        activate("freeze");
        const src = join(home, "src");
        mkdirSync(src);
        expect(cli([FREEZE, "set", src]).path).toBe(join(home, ".parax/projects/demo/freeze-dir.txt"));
        expect(pre("run_command", {CommandLine: "rm -r /"}).decision).toBe("deny");
        expect(pre("edit_file", {Path: "src/new"})).toEqual(ALLOW);
        expect(pre("write_file", {Path: "out"})).toEqual({decision: "deny",
            reason: `[freeze] Target "out" is outside ${JSON.stringify(`${src}/`)}.`,
        });
    });

    test.each(["relative", "   "])("rejects activation under a relative state root %j", (root) => {
        env.PARAX_STATE_ROOT = root;
        for (const command of [`bun "${CAREFUL}" careful-enable`, `bun "${FREEZE}" activate`]) {
            expect(pre("run_command", {CommandLine: command})).toEqual({decision: "deny",
                reason: "[parax] AGY safety check failed: ParaX state root must be absolute",
            });
        }
        expect(existsSync(join(home, root))).toBe(false);
        expect(existsSync(sessions)).toBe(false);
    });

    test("denies HIGH and malformed active commands and forces a fresh decision for every MEDIUM", () => {
        const high = {CommandLine: "rm -r /"};
        expect(pre("run_command", high)).toEqual(ALLOW);
        activate("careful");
        expect(pre("run_command", high).decision).toBe("deny");
        expect(pre("run_command", high, "two")).toEqual(ALLOW);
        expect(pre("run_command", {CommandLine: "pwd"})).toEqual(ALLOW);
        for (let i = 0; i < 2; i += 1) {
            expect(pre("run_command", {CommandLine: "git reset --hard"}).decision).toBe("force_ask");
        }
        expect(pre("run_command", {CommandLine: 42}).decision).toBe("deny");
        expect(hook("careful-hook", "{").decision).toBe("deny");
        expect(hook("careful-hook", {hookEventName: "PreToolUse", conversationId: "one", toolCall: {name: []}}).decision).toBe("deny");
        writeFileSync(join(sessions, "session-one/careful"), "invalid");
        const invalid = pre("run_command", {CommandLine: "pwd"});
        expect(invalid.decision).toBe("deny");
        expect(invalid.reason).toContain("Invalid AGY careful activation record");
    });

    test("forces confirmation when shared checks fail", () => {
        activate("careful");
        mkdirSync(join(home, ".parax/parax.db"));
        const result = pre("run_command", {CommandLine: "pwd"});
        expect(result.decision).toBe("force_ask");
        expect(result.reason).toContain("could not complete");
    });

    test("resolves both path fields, keeps the project boundary separate and denies uncheckable writes", () => {
        const src = join(home, "src");
        mkdirSync(src);
        symlinkSync(home, join(src, "link"));
        cli([FREEZE, "set", src]);
        expect(pre("write_file", {Path: "other"})).toEqual(ALLOW);
        activate("freeze");
        expect(pre("edit_file", {Path: "src/nested/new"})).toEqual(ALLOW);
        expect(pre("edit_file", {TargetFile: "src-old/file"}).decision).toBe("deny");
        expect(pre("write_file", {Path: "src/link/out"}).decision).toBe("deny");
        expect(pre("edit_file", {Path: "src/../out", TargetFile: "src/in"}).decision).toBe("deny");
        expect(pre("write_file", {}).decision).toBe("deny");
        expect(pre("write_file", {Path: "out"}, "two")).toEqual(ALLOW);
        env.SLUG = "other";
        expect(pre("write_file", {Path: "out"})).toEqual(ALLOW);
        env.SLUG = "demo";
        cli([FREEZE, "clear"]);
        expect(pre("write_file", {Path: "out"})).toEqual(ALLOW);
        cli([FREEZE, "set", src]);
        expect(pre("write_file", {Path: "out"}).decision).toBe("deny");
        writeFileSync(join(home, ".parax/projects/demo/freeze-dir.txt"), "bad");
        expect(pre("write_file", {Path: "src/in"}).decision).toBe("deny");
    });

    test("both wrappers discard partial output on failure and fail closed without Bun", () => {
        for (const [name, decision] of [["careful-hook", "force_ask"], ["freeze-hook", "deny"]] as const) {
            expect(hook(name, {}, {PATH: home, BUN_INSTALL: ""}).decision).toBe(decision);
        }
        const preload = join(home, "partial.ts");
        writeFileSync(preload, 'console.log("partial"); process.exit(1);');
        const failure = {BUN_OPTIONS: `--preload=${preload}`};
        expect(hook("careful-hook", {}, failure).decision).toBe("force_ask");
        expect(hook("freeze-hook", {}, failure).decision).toBe("deny");
    });

    test.each([undefined, ""])("SessionStart prunes only stale sessions with state root %j", (root) => {
        env.PARAX_STATE_ROOT = root;
        const old = new Date(Date.now() - 8 * 86400000);
        for (const name of ["session-one", "session-old", "session-new", "unrelated"]) {
            const path = join(sessions, name);
            mkdirSync(path, {recursive: true});
            if (name !== "session-new") {
                utimesSync(path, old, old);
            }
        }
        const boundary = cli([FREEZE, "set", home]).path;
        expect(hook("recovery-hook", {hookEventName: "SessionStart", conversationId: "one"})).toEqual({});
        expect(existsSync(join(sessions, "session-old"))).toBe(false);
        expect(hook("recovery-hook", {hookEventName: "SessionStart", conversationId: "two"})).toEqual({});
        for (const name of ["session-one", "session-new", "unrelated"]) {
            expect(existsSync(join(sessions, name))).toBe(true);
        }
        expect(existsSync(boundary)).toBe(true);
    });

    test("the recovery hook skips startup cleanup only for supervised jobs", () => {
        const stale = join(sessions, "session-old");
        mkdirSync(stale, {recursive: true});
        const old = new Date(Date.now() - 8 * 86400000);
        utimesSync(stale, old, old);
        const event = {hookEventName: "SessionStart", conversationId: "one"};
        expect(hook("recovery-hook", event, {PARAX_SUPERVISED_JOB_ID: "job-123"})).toEqual({});
        expect(existsSync(stale)).toBe(true);
        expect(hook("recovery-hook", event, {PARAX_SUPERVISED_JOB_ID: "   "})).toEqual({});
        expect(existsSync(stale)).toBe(false);
    });
});

test("AGY question fallback preserves answers and cancellation but replaces errors and skipped or missing answers", () => {
    const event = {hookEventName: "PostToolUse", toolCall: {name: "ask_question"}, error: ""};
    expect(hook("question-fallback-hook", {...event, result: "A1: Red"})).toEqual({});
    expect(hook("question-fallback-hook", {...event, result: "A1: tool result missing"})).toEqual({});
    expect(hook("question-fallback-hook", {...event, error: "user cancelled ask_question", result: ""})).toEqual({});
    expect(hook("question-fallback-hook", {...event, toolCall: {name: "other"}})).toEqual({});
    for (const result of [undefined, "", "  ", "User Skipped", "A1: User Skipped", "A1: Yes\nA2: User Skipped", "A1: Red\nA2:", "tool result missing"]) {
        expect(hook("question-fallback-hook", {...event, result}, {PARAX_SESSION_KIND: "interactive"}))
            .toEqual({overwriteResult: directiveFor("interactive")});
    }
    expect(hook("question-fallback-hook", {...event, error: "tool failed", result: "partial"}, {PARAX_SESSION_KIND: "spawned"}))
        .toEqual({overwriteResult: directiveFor("spawned")});
});

test("AGY question fallback checks non-string errors without treating them as cancellations", () => {
    const event = {hookEventName: "PostToolUse", toolCall: {name: "ask_question"}, result: "A1: Red"};
    for (const error of [{message: "failed"}, true, ["user cancelled ask_question"]]) {
        expect(hook("question-fallback-hook", {...event, error}, {PARAX_SESSION_KIND: "interactive"}))
            .toEqual({overwriteResult: directiveFor("interactive")});
    }
    for (const error of [false, "   "]) {
        expect(hook("question-fallback-hook", {...event, error})).toEqual({});
    }
});

/**
 * 构造 AGY 主会话执行技能时中断的事件和转录记录
 */
function interruptedTurn() {
    const transcriptPath = join(home, "transcript_full.jsonl");
    const lastUserInput = "/parax:parax-careful test";
    const user = {type: "USER_INPUT", source: "USER_EXPLICIT", content: `<USER_REQUEST>\n${lastUserInput}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n/parax:parax-careful is a [Slash Command]:\n<SKILL>The user has explicitly invoked the (parax:parax-careful) skill.\n</SKILL>\n</ADDITIONAL_METADATA>`};
    const event = {hookEventName: "Stop", conversationId: "one", rootConversationId: "one", lastUserInput,
        transcriptPath, terminationReason: "ERROR", error: "request failed: HTTP 503", continuationActive: false, executionNum: 0};
    return {event, user, transcriptPath, lastUserInput};
}

test("direct recovery declines missing, empty and damaged transcripts", () => {
    const {event, user, transcriptPath} = interruptedTurn();
    expect(handleAgyRecoveryHook(event, env)).toEqual({});
    for (const text of ["", "   ", `${JSON.stringify(user)}\n{`]) {
        writeFileSync(transcriptPath, text);
        expect(handleAgyRecoveryHook(event, env)).toEqual({});
    }
});

test("Stop resumes only the interrupted active ParaX main turn once, never during a question", () => {
    const {event, user, transcriptPath, lastUserInput} = interruptedTurn();
    expect(hook("recovery-hook", event)).toEqual({});
    writeFileSync(transcriptPath, JSON.stringify(user));
    expect(hook("recovery-hook", event)).toEqual({decision: "continue", reason: RECOVERY_PROMPT});
    expect(hook("recovery-hook", event, {PARAX_SUPERVISED_JOB_ID: "job-123"})).toEqual({});
    expect(hook("recovery-hook", event, {PARAX_SUPERVISED_JOB_ID: "   "})).toEqual({decision: "continue", reason: RECOVERY_PROMPT});
    expect(existsSync(join(home, ".parax"))).toBe(false);
    for (const change of [{conversationId: "child"}, {rootConversationId: undefined}, {conversationId: "", rootConversationId: ""},
        {hookEventName: "PreToolUse"}, {terminationReason: "NO_TOOL_CALL"}, {terminationReason: "USER_CANCELED"},
        {error: "HTTP 401"}, {continuationActive: true}, {continuationActive: undefined}, {executionNum: 1},
        {lastUserInput: "mention /parax-careful"}, {lastUserInput: "/parax-review other"}]) {
        expect(hook("recovery-hook", {...event, ...change})).toEqual({});
    }
    const ask = {type: "PLANNER_RESPONSE", tool_calls: [{name: "ask_question"}]};
    for (const steps of [[user, ask], [user, ask, {type: "GENERIC", status: "DONE", content: "A1: User Skipped"}],
        [user, ask, {type: "GENERIC", status: "DONE", content: "A1: Red\nA2:"}],
        [user, {...user, content: "unrelated"}], [{...user, content: lastUserInput}]]) {
        writeFileSync(transcriptPath, steps.map((step) => JSON.stringify(step)).join("\n"));
        expect(hook("recovery-hook", event)).toEqual({});
    }
    const answered = {type: "GENERIC", status: "DONE", content: "A1: Red"};
    writeFileSync(transcriptPath, [user, ask, answered].map((step) => JSON.stringify(step)).join("\n"));
    expect(hook("recovery-hook", event)).toEqual({decision: "continue", reason: RECOVERY_PROMPT});
    const configured = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-config.ts"), "set", "api_recovery_enabled", "false"], {env, cwd: home});
    expect(configured.exitCode, configured.stderr.toString()).toBe(0);
    expect(hook("recovery-hook", event)).toEqual({});
});
