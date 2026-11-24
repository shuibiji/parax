/**
 * @fileoverview 验证生产 Codex 适配器的状态和子命令决策分支
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    statSync,
    utimesSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-codex.ts");
const SESSION_ID = "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90c";
const FOLLOW_UP = "Return only the new delta marker DELTA_ONLY_7f31.";

interface CliResult {
    exitCode: number;
    stdout: string;
    stderr: string;
    json: Record<string, unknown>;
}

let sandbox = UNINITIALIZED_DIR;
let home = UNINITIALIZED_DIR;
let repo = UNINITIALIZED_DIR;
let fakeBin = UNINITIALIZED_DIR;
let codexHome = UNINITIALIZED_DIR;
let callLog = UNINITIALIZED_DIR;

/**
 * 在夹具仓库中执行 Git 命令
 * @param args Git 参数
 * @returns 标准输出
 */
function git(...args: string[]): string {
    const result = spawnSync("git", args, {cwd: repo, encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
    return (result.stdout ?? "").trim();
}

/**
 * 在夹具 PATH 中安装工具符号链接
 * @param name 工具名称
 * @param target 链接目标
 */
function installToolLink(name: string, target: string): void {
    const path = join(fakeBin, name);
    if (!existsSync(path)) {
        symlinkSync(target, path);
    }
}

/**
 * 安装可配置行为的 Codex 夹具程序
 */
function installFakeCodex(): void {
    const fake = join(fakeBin, "codex");
    writeFileSync(fake, `#!${process.execPath}
import {appendFileSync, readFileSync} from "node:fs";

const args = process.argv.slice(2);
const scenario = process.env.FAKE_CODEX_SCENARIO ?? "ok";
if (args[0] === "--version") {
    console.log(process.env.FAKE_VERSION || (scenario === "version-bad" ? "codex-cli 0.120.1" : "codex-cli 1.0.0"));
    process.exit(0);
}
const stdin = await Bun.stdin.text();
appendFileSync(process.env.FAKE_CODEX_CALL_LOG!, JSON.stringify({
    args,
    cwd: process.cwd(),
    stdin,
    auth: {
        codex: process.env.CODEX_API_KEY ?? null,
        openai: process.env.OPENAI_API_KEY ?? null,
    },
}) + "\\n");
if (process.env.FAKE_CODEX_STDOUT) {
    process.stdout.write(readFileSync(process.env.FAKE_CODEX_STDOUT, "utf8"));
    process.stderr.write(readFileSync(process.env.FAKE_CODEX_STDERR, "utf8"));
    process.exit(0);
}
if (scenario === "model-rejected") {
    console.error("The chosen model is not supported for this account");
    process.exit(1);
}
if (scenario === "probe-transient") {
    console.error(process.env.FAKE_PROBE_ERROR || "network unavailable");
    process.exit(7);
}
if (scenario === "timeout") {
    await Bun.sleep(5_000);
    process.exit(0);
}
console.log(JSON.stringify({type: "thread.started", thread_id: process.env.FAKE_SESSION_ID}));
if (scenario === "runtime-auth") {
    console.log(JSON.stringify({type: "error", message: "401 Unauthorized: invalid_api_key"}));
    process.exit(7);
}
if (scenario !== "no-content") {
    console.log(JSON.stringify({
        type: "item.completed",
        item: {
            type: "agent_message",
            text: scenario === "failed-content"
                ? "Recommendation: keep the partial answer because it contains usable evidence"
                : "Recommendation: continue because the fixture completed",
        },
    }));
}
if (scenario === "partial-timeout") {
    await Bun.sleep(5_000);
}
if (scenario === "early-signal") {
    process.kill(process.pid, "SIGTERM");
}
if (scenario === "terminal-failure") {
    console.log(JSON.stringify({type: "turn.failed", error: {message: "stream ended early"}}));
    process.exit(0);
}
if (scenario === "missing-completion") {
    process.exit(0);
}
if (scenario === "warning") {
    console.log(JSON.stringify({type: "item.completed", item: {type: "error", message: "optional lookup failed"}}));
}
console.log(JSON.stringify({
    type: "turn.completed",
    usage: {
        input_tokens: 4,
        cached_input_tokens: 0,
        output_tokens: 8,
        reasoning_output_tokens: 0,
    },
}));
process.exit(scenario === "failed-content" ? 9 : 0);
`);
    chmodSync(fake, 0o755);
}

/**
 * 构造 Codex 适配器夹具环境
 * @param extra 环境变量覆盖值
 * @returns 子进程环境变量
 */
function env(extra: Record<string, string> = {}): Record<string, string> {
    return {
        HOME: home,
        PARAX_STATE_ROOT: join(home, ".parax"),
        CODEX_HOME: codexHome,
        PATH: fakeBin,
        REPO_ROOT: repo,
        PARAX_CODEX_EXPLICIT: "1",
        CODEX_API_KEY: "",
        OPENAI_API_KEY: "",
        FAKE_CODEX_CALL_LOG: callLog,
        FAKE_SESSION_ID: SESSION_ID,
        ...extra,
    };
}

/**
 * 执行 Codex 适配器命令
 * @param args 适配器参数
 * @param stdin 标准输入
 * @param extraEnv 环境变量覆盖值
 * @returns CLI 状态和输出
 */
function runCli(args: string[], stdin = "", extraEnv: Record<string, string> = {}): CliResult {
    const result = Bun.spawnSync([process.execPath, CLI, ...args], {
        cwd: repo,
        env: env(extraEnv),
        stdin: Buffer.from(stdin),
        stdout: "pipe",
        stderr: "pipe",
        timeout: 20_000,
    });
    const stdout = result.stdout.toString();
    return {
        exitCode: result.exitCode,
        stdout,
        stderr: result.stderr.toString(),
        json: stdout ? JSON.parse(stdout) as Record<string, unknown> : {},
    };
}

/**
 * 通过假 Codex 将事件交给生产执行路径解析
 * @param events 事件序列或已有 JSONL 样本
 * @param stderr 错误输出样本
 */
function replay(events: unknown[] | string, stderr = ""): CliResult {
    const outputFile = join(sandbox, "replay.jsonl");
    const errorFile = join(sandbox, "replay.stderr");
    writeFileSync(outputFile, typeof events === "string" ? events : events.map((event) => JSON.stringify(event)).join("\n"));
    writeFileSync(errorFile, stderr);
    return runCli(["run", "consult"], "Replay the supplied events", {
        CODEX_API_KEY: "fixture-key", FAKE_CODEX_STDOUT: outputFile, FAKE_CODEX_STDERR: errorFile,
    });
}

/**
 * 返回 Codex 会话状态文件路径
 * @returns 会话状态文件路径
 */
function sessionFile(): string {
    return join(home, ".parax", "projects", "acme-widget", "codex-session.json");
}

/**
 * 写入可恢复的 Codex 会话状态
 * @returns 写入的会话状态正文
 */
function seedSession(): string {
    mkdirSync(join(sessionFile(), ".."), {recursive: true});
    const content = `${JSON.stringify({
        session_id: SESSION_ID,
        branch: "feature/continuity",
        saved_at: "2026-08-19T00:00:00.000Z",
    })}\n`;
    writeFileSync(sessionFile(), content);
    return content;
}

/**
 * 读取 Codex 夹具调用记录
 * @returns Codex 调用参数、目录、输入和凭据环境
 */
function calls(): Array<{
    args: string[];
    cwd: string;
    stdin: string;
    auth: {codex: string | null; openai: string | null};
}> {
    if (!existsSync(callLog)) {
        return [];
    }
    return readFileSync(callLog, "utf8").trim().split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as {
            args: string[];
            cwd: string;
            stdin: string;
            auth: {codex: string | null; openai: string | null};
        });
}

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-codex-decisions-"));
    home = join(sandbox, "home");
    repo = join(sandbox, "repo");
    fakeBin = join(sandbox, "bin");
    codexHome = join(home, ".codex");
    callLog = join(sandbox, "codex-calls.jsonl");
    for (const path of [home, repo, fakeBin, codexHome]) {
        mkdirSync(path, {recursive: true});
    }
    installToolLink("bun", process.execPath);
    const gitPath = Bun.which("git");
    if (!gitPath) {
        throw new Error("git is required for Codex adapter tests");
    }
    installToolLink("git", gitPath);
    installFakeCodex();

    git("init", "-q", "-b", "main");
    git("config", "user.name", "parax test");
    git("config", "user.email", "parax@test.invalid");
    git("remote", "add", "origin", "https://example.com/acme/widget.git");
    writeFileSync(join(repo, "README.md"), "base\n");
    git("add", "README.md");
    git("commit", "-q", "-m", "base");
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

describe("Codex adapter production status branches", () => {
    test("missing authentication emits auth_failed before Codex execution", () => {
        const result = runCli(["run", "consult", "low"], "question");
        expect(result.exitCode).toBe(1);
        expect(result.json["status"]).toBe("auth_failed");
        expect(result.json["auth_failed"]).toBe(true);
        expect(calls()).toEqual([]);
    });

    test("runtime authentication rejection emits auth_failed", () => {
        writeFileSync(join(codexHome, "auth.json"), "{}\n");
        const result = runCli(
            ["run", "consult", "low"],
            "question",
            {FAKE_CODEX_SCENARIO: "runtime-auth"},
        );
        expect(result.exitCode).toBe(1);
        expect(result.json["status"]).toBe("auth_failed");
        expect(result.json["auth_failed"]).toBe(true);
        expect(result.json["reason"]).toContain("codex login");
    });

    test("nonzero exit preserves failed agent_text and the saved pointer", () => {
        writeFileSync(join(codexHome, "auth.json"), "{}\n");
        const before = seedSession();
        const result = runCli(
            ["resume", SESSION_ID],
            FOLLOW_UP,
            {FAKE_CODEX_SCENARIO: "failed-content", CODEX_SAVE_SESSION: "1"},
        );
        expect(result.exitCode).toBe(1);
        expect(result.json["status"]).toBe("failed");
        expect(result.json["agent_text"]).toContain("usable evidence");
        expect(result.json["exit_code"]).toBe(9);
        expect(result.json["session_saved"]).toBe(false);
        expect(readFileSync(sessionFile(), "utf8")).toBe(before);
    });

    test("zero exit without an agent message emits no_content and preserves the pointer", () => {
        writeFileSync(join(codexHome, "auth.json"), "{}\n");
        const before = seedSession();
        const result = runCli(
            ["resume", SESSION_ID],
            FOLLOW_UP,
            {FAKE_CODEX_SCENARIO: "no-content", CODEX_SAVE_SESSION: "1"},
        );
        expect(result.exitCode).toBe(1);
        expect(result.json["status"]).toBe("no_content");
        expect(result.json["agent_text"]).toBe("");
        expect(result.json["session_saved"]).toBe(false);
        expect(readFileSync(sessionFile(), "utf8")).toBe(before);
    });

    test("a process killed at the configured deadline emits timeout", () => {
        writeFileSync(join(codexHome, "auth.json"), "{}\n");
        const result = runCli(
            ["run", "consult", "low"],
            "question",
            {FAKE_CODEX_SCENARIO: "timeout", CODEX_TIMEOUT_MS: "100"},
        );
        expect(result.exitCode).toBe(1);
        expect(result.json["status"]).toBe("timeout");
        expect(result.json["reason"]).toContain("exceeded 100ms");
    });

    test("a missing Codex binary emits unavailable", () => {
        unlinkSync(join(fakeBin, "codex"));
        const result = runCli(["run", "consult", "low"], "question");
        expect(result.exitCode).toBe(1);
        expect(result.json["status"]).toBe("unavailable");
        expect(result.json["reason"]).toContain("not found");
    });

    test("a known-bad Codex release warns and still executes the request", () => {
        writeFileSync(join(codexHome, "auth.json"), "{}\n");
        const result = runCli(
            ["run", "consult", "low"],
            "question",
            {FAKE_CODEX_SCENARIO: "version-bad"},
        );
        expect(result.exitCode).toBe(0);
        expect(result.json["status"]).toBe("ok");
        expect(result.stderr).toContain("0.120.1");
        expect(calls()).toHaveLength(1);
    });
});

describe("Codex adapter production subcommand dispatch", () => {
    test("detect reports clean and dirty main-branch states", () => {
        const clean = runCli(["detect"]);
        expect(clean.exitCode).toBe(0);
        expect(clean.json).toEqual({diff_exists: false, suggested_mode: "ask"});

        writeFileSync(join(repo, "README.md"), "changed\n");
        const dirty = runCli(["detect"]);
        expect(dirty.exitCode).toBe(0);
        expect(dirty.json).toEqual({diff_exists: true, suggested_mode: "review"});
    });

    test("CODEX_API_KEY wins over OPENAI_API_KEY in the Codex child", () => {
        const result = runCli(
            ["run", "consult", "low"],
            "question",
            {CODEX_API_KEY: "codex-key", OPENAI_API_KEY: "openai-key"},
        );
        expect(result.exitCode).toBe(0);
        expect(calls()[0]?.auth).toEqual({codex: "codex-key", openai: null});
    });

    test("OPENAI_API_KEY maps to CODEX_API_KEY when it is the only key", () => {
        const result = runCli(
            ["run", "consult", "low"],
            "question",
            {OPENAI_API_KEY: "openai-key"},
        );
        expect(result.exitCode).toBe(0);
        expect(calls()[0]?.auth).toEqual({codex: "openai-key", openai: null});
    });

    test("login-token execution removes empty API-key variables", () => {
        writeFileSync(join(codexHome, "auth.json"), "{}\n");
        const result = runCli(["run", "consult", "low"], "question");
        expect(result.exitCode).toBe(0);
        expect(calls()[0]?.auth).toEqual({codex: null, openai: null});
    });

    test("run sends the prompt through the production read-only argv with cached search", () => {
        writeFileSync(join(codexHome, "auth.json"), "{}\n");
        const result = runCli(["run", "consult", "high"], "question");
        expect(result.exitCode).toBe(0);
        expect(calls()[0]).toMatchObject({
            args: ["exec", "-", "-C", repo, "-s", "read-only", "-c", 'model_reasoning_effort="high"', "-c", 'web_search="cached"', "--json"],
            stdin: "question",
        });
    });

    test("resume sends only stdin delta through the production read-only argv", () => {
        writeFileSync(join(codexHome, "auth.json"), "{}\n");
        seedSession();
        const result = runCli(
            ["resume", SESSION_ID],
            FOLLOW_UP,
            {CODEX_SAVE_SESSION: "1"},
        );
        expect(result.exitCode).toBe(0);
        expect(result.json["status"]).toBe("ok");
        expect(result.json["session_saved"]).toBe(true);

        expect(calls()).toEqual([{
            args: [
                "exec",
                "resume",
                SESSION_ID,
                "-",
                "-c",
                'sandbox_mode="read-only"',
                "-c",
                'web_search="cached"',
                "--json",
            ],
            cwd: repo,
            stdin: FOLLOW_UP,
            auth: {codex: null, openai: null},
        }]);
        const saved = JSON.parse(readFileSync(sessionFile(), "utf8")) as Record<string, unknown>;
        expect(saved["session_id"]).toBe(SESSION_ID);
        expect(saved["branch"]).toBe("main");
    });
});


describe("Codex contracted execution", () => {
    test("native Review forwards its scope and explicit model without a prompt argument", () => {
        writeFileSync(join(codexHome, "auth.json"), "{}\n");
        const result = runCli(["run", "review", "high", "--base", "main", "--model", "chosen-model"]);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(calls()[0]).toMatchObject({cwd: repo, stdin: ""});
        const args = calls()[0]!.args;
        expect(args.slice(0, 4)).toEqual(["exec", "review", "--base", "main"]);
        expect(args).not.toContain("-");
        expect(args).toContain('sandbox_mode="read-only"');
        expect(args).toContain("chosen-model");
    });

    test("scope and stdin prompt cannot be combined", () => {
        const result = runCli(["run", "review", "high", "--base", "main"], "custom instructions", {CODEX_API_KEY: "fixture-key"});
        expect(result.exitCode).toBe(1);
        expect(result.json.reason).toContain("prompt");
        expect(calls()).toEqual([]);
    });

    test("conflicting or incomplete scopes stop before invoking Codex", () => {
        for (const args of [["--base"], ["--commit"], ["--base", "main", "--uncommitted"], ["--model"]]) {
            expect(runCli(["run", "review", "high", ...args]).exitCode).toBe(1);
        }
        expect(calls()).toEqual([]);
    });

    test("resume forwards explicit model and depth on each invocation", () => {
        const result = runCli(["resume", SESSION_ID, "xhigh", "-m", "chosen-model"], FOLLOW_UP, {CODEX_API_KEY: "fixture-key"});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(calls()[0]!.args).toContain('model_reasoning_effort="xhigh"');
        expect(calls()[0]!.args).toContain("chosen-model");
        expect(calls()[0]!.args).not.toContain("-C");
        expect(calls()[0]!.args).not.toContain("-s");
    });

    for (const scenario of ["missing-completion", "terminal-failure"]) {
        test(`${scenario} keeps the partial answer without reporting success or saving`, () => {
            const before = seedSession();
            const result = runCli(["resume", SESSION_ID], FOLLOW_UP, {
                CODEX_API_KEY: "fixture-key", CODEX_SAVE_SESSION: "1", FAKE_CODEX_SCENARIO: scenario,
            });
            expect(result.exitCode).toBe(1);
            expect(result.json.status).toBe("failed");
            expect(result.json.agent_text).toContain("fixture completed");
            expect(result.json.session_saved).toBe(false);
            expect(readFileSync(sessionFile(), "utf8")).toBe(before);
        });
    }

    test("a nonterminal item warning does not invalidate a completed answer", () => {
        const result = runCli(["run", "consult"], "question", {CODEX_API_KEY: "fixture-key", FAKE_CODEX_SCENARIO: "warning"});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.json.status).toBe("ok");
    });

    test("detect distinguishes a Git failure from an empty diff", () => {
        git("branch", "-m", "topic");
        const result = runCli(["detect"]);
        expect(result.exitCode).toBe(1);
        expect(result.json).not.toHaveProperty("diff_exists");
        expect(result.json.reason).toBeTruthy();
    });

    test("invalid session IDs cannot replace a saved pointer", () => {
        const before = seedSession();
        const result = runCli(["run", "consult"], "question", {
            CODEX_API_KEY: "fixture-key", CODEX_SAVE_SESSION: "1", FAKE_SESSION_ID: "not-a-uuid",
        });
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.json.session_saved).toBe(false);
        expect(readFileSync(sessionFile(), "utf8")).toBe(before);
    });

    test("a non-consult call cannot save the consult pointer", () => {
        const before = seedSession();
        const result = runCli(["run", "review"], "question", {
            CODEX_API_KEY: "fixture-key", CODEX_SAVE_SESSION: "1", FAKE_SESSION_ID: "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90d",
        });
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.json.session_saved).toBe(false);
        expect(readFileSync(sessionFile(), "utf8")).toBe(before);
    });
});


describe("Codex explicit model readiness", () => {
    test("lightweight probe does not make a model request", () => {
        const result = runCli(["probe"], "", {CODEX_API_KEY: "fixture-key", PARAX_CODEX_EXPLICIT: "0"});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.json.model_status).toBeUndefined();
        expect(calls()).toEqual([]);
    });

    for (const [scenario, status, ttl, code] of [
        ["ok", "MODEL_OK", 3600, 0], ["model-rejected", "MODEL_UNUSABLE", 900, 1],
    ] as const) {
        test(`${status} uses its default cache until expiry`, () => {
            const extra = {CODEX_API_KEY: "fixture-key", FAKE_CODEX_SCENARIO: scenario};
            const first = runCli(["probe"], "", extra);
            expect(first.exitCode, first.stderr).toBe(code);
            expect(first.json.model_status).toBe(status);
            expect(calls()).toHaveLength(1);
            expect(calls()[0]!.stdin).toBe("Reply OK");
            expect(calls()[0]!.args).toContain("read-only");
            const cached = runCli(["probe"], "", extra);
            expect(cached.exitCode).toBe(code);
            expect(cached.json.reason).toContain("cached, not tested");
            expect(calls()).toHaveLength(1);
            const file = join(home, ".parax", ".codex-model-probe");
            const [savedStatus, timestamp, times] = readFileSync(file, "utf8").trim().split(" ");
            expect(savedStatus).toBe(status);
            writeFileSync(file, `${savedStatus} ${Number(timestamp) - ttl - 1} ${times}\n`);
            expect(runCli(["probe"], "", extra).json.model_status).toBe(status);
            expect(calls()).toHaveLength(2);
        });
    }

    test("both config and auth modification times invalidate a default cache", () => {
        const extra = {CODEX_API_KEY: "fixture-key"};
        for (const name of ["config.toml", "auth.json"]) {
            writeFileSync(join(codexHome, name), name.endsWith("toml") ? 'model = "fixture"\n' : "{}\n");
        }
        expect(runCli(["probe"], "", extra).exitCode).toBe(0);
        for (const [index, name] of ["config.toml", "auth.json"].entries()) {
            const file = join(codexHome, name);
            const changed = new Date(statSync(file).mtimeMs + 10_000);
            utimesSync(file, changed, changed);
            expect(runCli(["probe"], "", extra).exitCode).toBe(0);
            expect(calls()).toHaveLength(index + 2);
        }
    });

    test("explicit model requests bypass and preserve the default cache", () => {
        const extra = {CODEX_API_KEY: "fixture-key"};
        runCli(["probe"], "", extra);
        const file = join(home, ".parax", ".codex-model-probe");
        const before = readFileSync(file, "utf8");
        for (let i = 0; i < 2; i++) {
            expect(runCli(["probe", "--model", "custom model"], "", extra).exitCode).toBe(0);
        }
        expect(calls()).toHaveLength(3);
        expect(calls()[1]!.args).toContain("custom model");
        expect(readFileSync(file, "utf8")).toBe(before);
    });

    test("uncertain failures are not cached and do not block the business request", () => {
        const extra = {CODEX_API_KEY: "fixture-key", FAKE_CODEX_SCENARIO: "probe-transient"};
        for (let i = 0; i < 2; i++) {
            const result = runCli(["probe"], "", extra);
            expect(result.exitCode).toBe(0);
            expect(result.json.model_status).toBe("MODEL_PROBE_INCONCLUSIVE");
        }
        expect(calls()).toHaveLength(2);
        expect(existsSync(join(home, ".parax", ".codex-model-probe"))).toBe(false);
    });

    test("cache write failure preserves a real probe result and reports the failure", () => {
        mkdirSync(join(home, ".parax", ".codex-model-probe"), {recursive: true});
        const result = runCli(["probe"], "", {CODEX_API_KEY: "fixture-key"});
        expect(result.exitCode).toBe(0);
        expect(result.json.model_status).toBe("MODEL_OK");
        expect(result.json.reason).toContain("model cache not saved");
    });

    test("a directory is not an authentication file", () => {
        mkdirSync(join(codexHome, "auth.json"));
        const result = runCli(["probe"]);
        expect(result.exitCode).toBe(2);
        expect(calls()).toEqual([]);
    });

    test("version matching does not confuse 0.120.10 with 0.120.1", () => {
        const result = runCli(["run", "consult"], "question", {CODEX_API_KEY: "fixture-key", FAKE_VERSION: "codex-cli 0.120.10"});
        expect(result.exitCode).toBe(0);
        expect(result.stderr).not.toContain("known-bad");
    });
});


describe("Codex failure and scope preservation", () => {
    test.each(["--commit", "--uncommitted"])("forwards the native %s scope without a prompt", (flag) => {
        const scope = flag === "--commit" ? [flag, git("rev-parse", "HEAD")] : [flag];
        const result = runCli(["run", "review", "high", ...scope], "", {CODEX_API_KEY: "fixture-key"});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(calls()[0]!.args.slice(0, scope.length + 2)).toEqual(["exec", "review", ...scope]);
        expect(calls()[0]!.stdin).toBe("");
    });

    test.each([["partial-timeout", "timeout"], ["early-signal", "failed"]])("%s preserves partial output and the old pointer", (scenario, status) => {
        const before = seedSession();
        const result = runCli(["resume", SESSION_ID, "medium"], FOLLOW_UP, {
            CODEX_API_KEY: "fixture-key", CODEX_SAVE_SESSION: "1",
            FAKE_CODEX_SCENARIO: scenario!, CODEX_TIMEOUT_MS: "250",
        });
        expect(result.exitCode).toBe(1);
        expect(result.json.status).toBe(status);
        expect(result.json.agent_text).toContain("fixture completed");
        expect(result.json.session_saved).toBe(false);
        expect(readFileSync(sessionFile(), "utf8")).toBe(before);
        if (scenario === "early-signal") {
            expect(result.json.reason).toContain("not a timeout");
        }
    });

    test("a pointer publication failure does not discard a complete answer", () => {
        mkdirSync(sessionFile(), {recursive: true});
        const result = runCli(["run", "consult"], "question", {CODEX_API_KEY: "fixture-key", CODEX_SAVE_SESSION: "1"});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.json.status).toBe("ok");
        expect(result.json.agent_text).toContain("fixture completed");
        expect(result.json.session_saved).toBe(false);
        expect(result.stderr).toContain("consult session not saved");
        expect(statSync(sessionFile()).isDirectory()).toBe(true);
    });

    test("non-explicit Consult cannot overwrite the independent pointer", () => {
        const before = seedSession();
        const result = runCli(["run", "consult"], "question", {
            CODEX_API_KEY: "fixture-key", CODEX_SAVE_SESSION: "1", PARAX_CODEX_EXPLICIT: "0",
        });
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.json.session_saved).toBe(false);
        expect(readFileSync(sessionFile(), "utf8")).toBe(before);
    });

    test("an invalid business directory cannot fall back to another repository", () => {
        const result = runCli(["run", "consult"], "question", {CODEX_API_KEY: "fixture-key", REPO_ROOT: home});
        expect(result.exitCode).toBe(1);
        expect(result.json.status).toBe("unavailable");
        expect(calls()).toEqual([]);
    });

    test("damaged and future caches trigger a real probe instead of reusing readiness", () => {
        const cache = join(home, ".parax", ".codex-model-probe");
        mkdirSync(join(cache, ".."), {recursive: true});
        for (const content of ["invalid\n", `MODEL_OK ${Math.floor(Date.now() / 1000) + 3600} 0-0\n`]) {
            writeFileSync(cache, content);
            const count = calls().length;
            const result = runCli(["probe"], "", {CODEX_API_KEY: "fixture-key"});
            expect(result.exitCode).toBe(0);
            expect(calls()).toHaveLength(count + 1);
            expect(result.json.reason).not.toContain("cached, not tested");
        }
    });
});


describe("Codex shared baseline detection", () => {
    test.each(["remote", "local"])("uses the resolved %s target instead of the default branch", (location) => {
        git("branch", "release");
        writeFileSync(join(repo, "README.md"), "main changes\n");
        git("add", "README.md");
        git("commit", "-qm", "main changes");
        git("update-ref", "refs/remotes/origin/main", "HEAD");
        git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
        if (location === "remote") {
            git("update-ref", "refs/remotes/origin/release", "release");
            git("branch", "-f", "release", "HEAD");
        }
        const result = runCli(["detect"], "", {BASE_BRANCH: "release"});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.json).toEqual({diff_exists: true, suggested_mode: "review"});
    });

    test("an unresolved supplied baseline cannot fall back to main", () => {
        const result = runCli(["detect"], "", {BASE_BRANCH: "missing-branch"});
        expect(result.exitCode).toBe(1);
        expect(result.json).not.toHaveProperty("diff_exists");
        expect(result.json.reason).toContain("cannot resolve a base branch");
    });
});


describe("Codex model rejection classification", () => {
    test.each([
        "The model `missing-model` does not exist",
        "The model 'missing-model' was not found",
        "You do not have access to model `restricted-model`",
        '{"error":{"code":"model_not_found"}}',
    ])("caches a clear model rejection: %s", (message) => {
        const result = runCli(["probe"], "", {CODEX_API_KEY: "fixture-key",
            FAKE_CODEX_SCENARIO: "probe-transient", FAKE_PROBE_ERROR: message});
        expect(result.exitCode).toBe(1);
        expect(result.json.model_status).toBe("MODEL_UNUSABLE");
        expect(readFileSync(join(home, ".parax", ".codex-model-probe"), "utf8")).toStartWith("MODEL_UNUSABLE ");
    });

    test.each([
        "Selected model is at capacity. Please try a different model.",
        "permission denied while reading model configuration",
        "warning: Model metadata not found.\nnetwork unavailable",
    ])("does not cache an uncertain failure: %s", (message) => {
        const result = runCli(["probe"], "", {CODEX_API_KEY: "fixture-key",
            FAKE_CODEX_SCENARIO: "probe-transient", FAKE_PROBE_ERROR: message});
        expect(result.exitCode).toBe(0);
        expect(result.json.model_status).toBe("MODEL_PROBE_INCONCLUSIVE");
        expect(existsSync(join(home, ".parax", ".codex-model-probe"))).toBe(false);
    });

    test("metadata warnings and transport failures remain uncached and inconclusive", () => {
        const extra = {CODEX_API_KEY: "fixture-key", FAKE_CODEX_SCENARIO: "probe-transient",
            FAKE_PROBE_ERROR: "warning: Model metadata for `configured-model` not found.\nstream error: network unreachable"};
        for (let attempt = 0; attempt < 2; attempt++) {
            const result = runCli(["probe"], "", extra);
            expect(result.exitCode).toBe(0);
            expect(result.json.model_status).toBe("MODEL_PROBE_INCONCLUSIVE");
            expect(existsSync(join(home, ".parax", ".codex-model-probe"))).toBe(false);
        }
        expect(calls()).toHaveLength(2);
    });
});


describe("Codex production event parsing", () => {
    test("captured samples preserve answers, usage and session IDs", () => {
        for (const [index, name] of ["ok", "xhigh", "resume", "resume-stdin"].entries()) {
            const result = replay(
                readFileSync(join(ROOT, "test/fixtures", `codex-exec-${name}.jsonl`), "utf8"),
                readFileSync(join(ROOT, "test/fixtures", `codex-exec-${name}.stderr.txt`), "utf8"),
            );
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.json.status).toBe("ok");
            expect(result.json.agent_text).toBeTruthy();
            expect(result.json.session_id).toBeTruthy();
            expect(calls()).toHaveLength(index + 1);
            const tokens = result.json.tokens as Record<string, number>;
            expect(tokens.input_tokens).toBeGreaterThan(0);
            expect(tokens.output_tokens).toBeGreaterThan(0);
            if (name === "ok") {
                expect(Number.isFinite(tokens.cached_input_tokens)).toBe(true);
                expect(Number.isFinite(tokens.reasoning_output_tokens)).toBe(true);
                expect(String(result.json.trace).match(/\[codex ran\] /g)).toHaveLength(2);
                expect(result.json.malformed_lines).toBe(0);
            }
            if (name === "xhigh") {
                expect(tokens.reasoning_output_tokens).toBeGreaterThan(0);
            }
            if (name === "resume") {
                const original = readFileSync(join(ROOT, "test/fixtures/codex-exec-ok.jsonl"), "utf8")
                    .split("\n").filter(Boolean).map((line) => JSON.parse(line))
                    .find((event) => event.type === "thread.started");
                expect(result.json.session_id).toBe(original.thread_id);
            }
        }
    });

    test("a captured server error becomes the production failure reason", () => {
        const result = replay(readFileSync(join(ROOT, "test/fixtures/codex-exec-error.jsonl"), "utf8"),
            readFileSync(join(ROOT, "test/fixtures/codex-exec-error.stderr.txt"), "utf8"));
        expect(result.exitCode).toBe(1);
        expect(result.json.reason).toContain("invalid_request_error");
    });

    test.each([
        {input_tokens: 12, cached_input_tokens: 4, output_tokens: 3},
        {input_tokens: 12, output_tokens: 3},
        {input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0},
    ])("preserves the reported usage fields: %j", (usage) => {
        const result = replay([
            {type: "item.completed", item: {type: "agent_message", text: "Complete answer"}},
            {type: "turn.completed", usage},
        ]);
        expect(result.json.status).toBe("ok");
        expect(result.json.tokens).toEqual(usage);
    });

    test.each([undefined, {input_tokens: 1}, {input_tokens: -1, output_tokens: 2}])("keeps a completed answer with unknown usage: %j", (usage) => {
        const result = replay([
            {type: "item.completed", item: {type: "agent_message", text: "Complete answer"}},
            {type: "turn.completed", usage},
        ]);
        expect(result.json.status).toBe("ok");
        expect(result.json.tokens).toBeNull();
    });

    test("preserves the full answer while excluding command output from the capped trace", () => {
        const answer = "Complete public answer. ".repeat(1200);
        const result = replay([
            {type: "item.completed", item: {type: "agent_message", text: answer}},
            {type: "item.completed", item: {type: "command_execution", command: "git diff", aggregated_output: "PRIVATE_COMMAND_OUTPUT"}},
            {type: "item.completed", item: {type: "reasoning", text: "Public progress. ".repeat(1500)}},
            {type: "turn.completed"},
        ]);
        expect(result.json.status).toBe("ok");
        expect(result.json.agent_text).toBe(answer);
        expect(result.json.trace).toContain("Public progress");
        expect(result.json.trace).toContain("[codex ran] git diff");
        expect(result.json.trace).not.toContain("PRIVATE_COMMAND_OUTPUT");
        expect(result.json.trace).toEndWith("[truncated]");
        expect(result.json.recommendation_valid).toBe(false);
    });

    test.each(["[P0] Stop", "P0: Stop", "[P1] Stop", "P1: Stop"])("reports blocking severity %s", (text) => {
        const result = replay([
            {type: "item.completed", item: {type: "agent_message", text}}, {type: "turn.completed"},
        ]);
        expect(result.json.status).toBe("ok");
        expect(result.json.has_p1).toBe(true);
    });

    test("keeps malformed-event diagnostics separate from a completed answer", () => {
        const result = replay([null, [], 1,
            {type: "item.completed", item: {type: "agent_message", text: "Complete answer"}},
            {type: "turn.completed"},
        ]);
        expect(result.json.malformed_lines).toBe(3);
        expect(result.json.status).toBe("ok");
    });
});
