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
const CLI = [join(ROOT, "bin", "parax-agent.ts"), "--host", "claude", "--agent", "codex"];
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
    const result = spawnSync("git", args, {cwd: repo, env: env(), encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
    return (result.stdout ?? "").trim();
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
if (process.env.FAKE_PRIOR_ERROR) {
    console.log(JSON.stringify({type: "error", message: "reconnecting"}));
    console.log(JSON.stringify({type: "error", message: process.env.FAKE_PRIOR_ERROR}));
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
if (scenario === "early-signal" || scenario === "early-kill") {
    process.kill(process.pid, scenario === "early-kill" ? "SIGKILL" : "SIGTERM");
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
        HOME: home, TMPDIR: sandbox,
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
    const result = Bun.spawnSync([process.execPath, ...CLI, ...args], {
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
        json: JSON.parse(stdout),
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
    symlinkSync(process.execPath, join(fakeBin, "bun"));
    const gitPath = Bun.which("git");
    if (!gitPath) {
        throw new Error("git is required for Codex adapter tests");
    }
    symlinkSync(gitPath, join(fakeBin, "git"));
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
        expect(result.json).toMatchObject({status: "auth_failed", auth_failed: true, exitCode: 2, exit_code: 2});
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
        expect(calls()).toHaveLength(1);
        expect(result.json).toMatchObject({status: "auth_failed", auth_failed: true, exit_code: 7});
        expect(result.json.reason).toContain("401 Unauthorized");
        expect(result.json.reason).toContain("codex login");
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
        expect(result.json.reason).toContain("exit 9");
        expect(result.json.reason).not.toContain("missing turn.completed");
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

    test("a timed out resume preserves the unverified session diagnostic and pointer", () => {
        const before = seedSession();
        const result = runCli(["resume", SESSION_ID], FOLLOW_UP, {
            CODEX_API_KEY: "fixture", CODEX_SAVE_SESSION: "1", FAKE_CODEX_SCENARIO: "timeout", CODEX_TIMEOUT_MS: "100",
        });
        expect(result.exitCode).toBe(1);
        expect(result.json).toMatchObject({status: "timeout", session_id: null, session_saved: false});
        expect(result.json.reason).toContain("resume session ID not verified");
        expect(result.json.reason).toContain("exceeded 100ms");
        expect(readFileSync(sessionFile(), "utf8")).toBe(before);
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
            args: ["exec", "-", "-C", repo, "-s", "read-only", "-c", 'web_search="cached"', "--json", "-c", 'model_reasoning_effort="high"'],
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
        expect(calls()).toEqual([{
            args: ["exec", "review", "--base", "main", "-c", 'sandbox_mode="read-only"', "-c", 'web_search="cached"',
                "--json", "-c", 'model_reasoning_effort="high"', "--model", "chosen-model"],
            cwd: repo, stdin: "", auth: {codex: null, openai: null},
        }]);
    });

    test("scope and stdin prompt cannot be combined", () => {
        const result = runCli(["run", "review", "high", "--base", "main"], "custom instructions", {CODEX_API_KEY: "fixture-key"});
        expect(result.exitCode).toBe(1);
        expect(result.json.reason).toContain("prompt");
        expect(calls()).toEqual([]);
    });

    test("conflicting or incomplete scopes stop before invoking Codex", () => {
        for (const [args, reason] of [
            [["--base"], "--base requires a value"],
            [["--commit"], "--commit requires a value"],
            [["--base", "main", "--uncommitted"], "Review scopes are mutually exclusive"],
            [["--model"], "--model requires a value"],
        ] as const) {
            const result = runCli(["run", "review", "high", ...args], "", {CODEX_API_KEY: "fixture-key"});
            expect(result.exitCode).toBe(1);
            expect(result.json.reason).toBe(reason);
        }
        expect(calls()).toEqual([]);
    });

    test("resume forwards explicit model and depth on each invocation", () => {
        const result = runCli(["resume", SESSION_ID, "xhigh", "-m", "chosen-model"], FOLLOW_UP, {CODEX_API_KEY: "fixture-key"});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(calls()).toEqual([{
            args: ["exec", "resume", SESSION_ID, "-", "-c", 'sandbox_mode="read-only"', "-c", 'web_search="cached"',
                "--json", "-c", 'model_reasoning_effort="xhigh"', "--model", "chosen-model"],
            cwd: repo, stdin: FOLLOW_UP, auth: {codex: "fixture-key", openai: null},
        }]);
    });

    for (const scenario of ["missing-completion", "terminal-failure"]) {
        test(`${scenario} keeps the partial answer without reporting success or saving`, () => {
            const before = seedSession();
            const result = runCli(["resume", SESSION_ID], FOLLOW_UP, {
                CODEX_API_KEY: "fixture-key", CODEX_SAVE_SESSION: "1", FAKE_CODEX_SCENARIO: scenario,
            });
            expect(result.exitCode).toBe(1);
            expect(result.json.status).toBe("failed");
            expect(result.json.reason).toContain(scenario === "missing-completion" ? "missing turn.completed event" : "stream ended early");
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
        expect(result.json.reason).toStartWith("cannot read branch diff:");
        expect(result.json.reason).toContain("refs/heads/main");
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
        expect(result.json).toMatchObject({available: true, status: "ok", exitCode: 0, exit_code: 0});
        expect(result.json.model_status).toBeUndefined();
        expect(calls()).toEqual([]);
    });

    for (const [scenario, status, ttl, code] of [
        ["ok", "MODEL_OK", 3600, 0], ["model-rejected", "MODEL_UNUSABLE", 900, 1],
    ] as const) {
        test(`${status} uses its default cache until expiry`, () => {
            writeFileSync(join(codexHome, "auth.json"), "{}");
            const extra = {FAKE_CODEX_SCENARIO: scenario};
            const first = runCli(["probe"], "", extra);
            expect(first.exitCode, first.stderr).toBe(code);
            expect(first.json.model_status).toBe(status);
            expect(calls()).toHaveLength(1);
            expect(calls()[0]).toMatchObject({stdin: "Reply OK", cwd: repo,
                args: ["exec", "-", "--skip-git-repo-check", "-s", "read-only", "-c", 'web_search="cached"']});
            const cached = runCli(["probe"], "", extra);
            expect(cached.exitCode).toBe(code);
            expect(cached.json.reason).toContain("cached, not tested");
            expect(calls()).toHaveLength(1);
            const file = join(home, ".parax", ".codex-model-probe");
            const [savedStatus, timestamp, times] = readFileSync(file, "utf8").trim().split(" ");
            expect(savedStatus).toBe(status);
            if (status === "MODEL_OK") {
                writeFileSync(file, `${savedStatus} ${Number(timestamp) - 901} ${times}\n`);
                expect(runCli(["probe"], "", extra).json.reason).toContain("cached, not tested");
                expect(calls()).toHaveLength(1);
            }
            writeFileSync(file, `${savedStatus} ${Number(timestamp) - ttl - 1} ${times}\n`);
            expect(runCli(["probe"], "", extra).json.model_status).toBe(status);
            expect(calls()).toHaveLength(2);
        });
    }

    test("both config and auth modification times invalidate a default cache", () => {
        for (const name of ["config.toml", "auth.json"]) {
            writeFileSync(join(codexHome, name), name.endsWith("toml") ? 'model = "fixture"\n' : "{}\n");
        }
        expect(runCli(["probe"]).exitCode).toBe(0);
        for (const [index, name] of ["config.toml", "auth.json"].entries()) {
            const file = join(codexHome, name);
            const changed = new Date(statSync(file).mtimeMs + 10_000);
            utimesSync(file, changed, changed);
            expect(runCli(["probe"]).exitCode).toBe(0);
            expect(calls()).toHaveLength(index + 2);
        }
    });

    test("explicit model requests bypass and preserve the default cache", () => {
        writeFileSync(join(codexHome, "auth.json"), "{}");
        runCli(["probe"]);
        const file = join(home, ".parax", ".codex-model-probe");
        const before = readFileSync(file, "utf8");
        for (let i = 0; i < 2; i++) {
            expect(runCli(["probe", "--model", "custom model"]).exitCode).toBe(0);
        }
        expect(calls()).toHaveLength(3);
        expect(calls()[1]!.args).toContain("custom model");
        expect(readFileSync(file, "utf8")).toBe(before);
    });

    test("uncertain failures are not cached and leave preflight available", () => {
        writeFileSync(join(codexHome, "auth.json"), "{}");
        const extra = {FAKE_CODEX_SCENARIO: "probe-transient"};
        for (let i = 0; i < 2; i++) {
            const result = runCli(["probe"], "", extra);
            expect(result.exitCode).toBe(0);
            expect(result.json).toMatchObject({available: true, model_status: "MODEL_PROBE_INCONCLUSIVE"});
        }
        expect(calls()).toHaveLength(2);
        expect(existsSync(join(home, ".parax", ".codex-model-probe"))).toBe(false);
    });

    test("cache write failure preserves a real probe result and reports the failure", () => {
        mkdirSync(join(home, ".parax", ".codex-model-probe"), {recursive: true});
        writeFileSync(join(codexHome, "auth.json"), "{}");
        const result = runCli(["probe"]);
        expect(result.exitCode).toBe(0);
        expect(result.json.model_status).toBe("MODEL_OK");
        expect(result.json.reason).toContain("model cache not saved");
    });

    test("a directory is not an authentication file", () => {
        mkdirSync(join(codexHome, "auth.json"));
        const result = runCli(["probe"]);
        expect(result.exitCode).toBe(2);
        expect(result.json).toMatchObject({status: "auth_failed", auth_failed: true, exitCode: 2, exit_code: 2});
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

    test.each([["partial-timeout", "timeout"], ["early-signal", "failed"], ["early-kill", "failed"]])("%s preserves partial output and the old pointer", (scenario, status) => {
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
        if (scenario === "partial-timeout") {
            expect(result.json.reason).toContain("exceeded 250ms");
        } else {
            expect(result.json.reason).toContain(scenario === "early-signal" ? "SIGTERM" : "SIGKILL");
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
        const auth = join(codexHome, "auth.json");
        writeFileSync(auth, "{}");
        const cache = join(home, ".parax", ".codex-model-probe");
        mkdirSync(join(cache, ".."), {recursive: true});
        for (const content of ["invalid\n", `MODEL_OK ${Math.floor(Date.now() / 1000) + 3600} 0-${Math.floor(statSync(auth).mtimeMs / 1000)}\n`]) {
            writeFileSync(cache, content);
            const count = calls().length;
            const result = runCli(["probe"]);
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
        git("tag", location === "remote" ? "origin/release" : "release");
        const result = runCli(["detect"], "", {BASE_BRANCH: "release"});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.json).toEqual({diff_exists: true, suggested_mode: "review"});
    });

    test("an unresolved supplied baseline cannot fall back to a tag or main", () => {
        git("tag", "missing-branch");
        const result = runCli(["detect"], "", {BASE_BRANCH: "missing-branch"});
        expect(result.exitCode).toBe(1);
        expect(result.json).not.toHaveProperty("diff_exists");
        expect(result.json.reason).toContain("fatal: Not a valid object name refs/heads/missing-branch");
    });
});


describe("Codex model rejection classification", () => {
    test.each([
        "model missing-model is not supported", "unsupported model: missing-model",
        "You do not have access to model restricted-model",
        "The model `missing-model` does not exist",
        "The model 'missing-model' was not found",
        "You do not have access to model `restricted-model`",
        '{"error":{"code":"model_not_found"}}',
    ])("caches a clear model rejection: %s", (message) => {
        writeFileSync(join(codexHome, "auth.json"), "{}");
        const result = runCli(["probe"], "", {FAKE_CODEX_SCENARIO: "probe-transient", FAKE_PROBE_ERROR: message});
        expect(result.exitCode).toBe(1);
        expect(result.json.model_status).toBe("MODEL_UNUSABLE");
        expect(readFileSync(join(home, ".parax", ".codex-model-probe"), "utf8")).toStartWith("MODEL_UNUSABLE ");
    });

    test.each([
        "unsupported model provider", "model provider not supported",
        "Selected model is at capacity. Please try a different model.",
        "permission denied while reading model configuration",
        "warning: Model metadata not found.\nnetwork unavailable",
        "warning: Model metadata for `configured-model` not found.\nstream error: network unreachable",
    ])("does not cache an uncertain failure: %s", (message) => {
        writeFileSync(join(codexHome, "auth.json"), "{}");
        const result = runCli(["probe"], "", {FAKE_CODEX_SCENARIO: "probe-transient", FAKE_PROBE_ERROR: message});
        expect(result.exitCode).toBe(0);
        expect(result.json.model_status).toBe("MODEL_PROBE_INCONCLUSIVE");
        expect(existsSync(join(home, ".parax", ".codex-model-probe"))).toBe(false);
    });
});


describe("Codex production event parsing", () => {
    test("captured samples preserve answers, usage and session IDs", () => {
        let original: string;
        for (const [index, name] of ["ok", "xhigh", "resume", "resume-stdin"].entries()) {
            const sample = readFileSync(join(ROOT, "test/fixtures", `codex-exec-${name}.jsonl`), "utf8");
            const events = sample.trim().split("\n").map(line => JSON.parse(line));
            const messages = events.filter(event => event.type === "item.completed" && event.item.type === "agent_message");
            const result = replay(sample, readFileSync(join(ROOT, "test/fixtures", `codex-exec-${name}.stderr.txt`), "utf8"));
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.json.status).toBe("ok");
            expect(result.json.agent_text).toBe(messages.map(event => event.item.text).join("\n"));
            expect(result.json.session_id).toBe(events.find(event => event.type === "thread.started").thread_id);
            expect(calls()).toHaveLength(index + 1);
            expect(result.json.tokens).toEqual(events.find((event) => event.type === "turn.completed").usage);
            if (name === "ok") {
                original = result.json.session_id as string;
                expect(String(result.json.trace).match(/\[codex ran\] /g)).toHaveLength(2);
                expect(result.json.malformed_lines).toBe(0);
            }
            if (name === "resume") {
                expect(result.json.session_id).toBe(original!);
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
        expect(result.json).toMatchObject({status: "ok", agent_text: "Complete answer"});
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
    });

    test("keeps malformed-event diagnostics separate from a completed answer", () => {
        const result = replay([null, [], 1,
            {type: "item.completed", item: {type: "agent_message", text: "Complete answer"}},
            {type: "turn.completed"},
        ]);
        expect(result.json.malformed_lines).toBe(3);
        expect(result.json).toMatchObject({status: "ok", agent_text: "Complete answer"});
    });
});


test.each(["ok", "no-content", "failed-content"])("resume rejects a different thread and preserves the requested pointer: %s", (scenario) => {
    const before = seedSession();
    const result = runCli(["resume", SESSION_ID], FOLLOW_UP, {CODEX_API_KEY: "fixture", CODEX_SAVE_SESSION: "1",
        FAKE_CODEX_SCENARIO: scenario, FAKE_SESSION_ID: "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90d"});
    expect(result.exitCode).toBe(1);
    expect(result.json).toMatchObject({status: "failed", session_saved: false, session_id: "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90d",
        reason: expect.stringContaining("resume session ID not verified")});
    expect(readFileSync(sessionFile(), "utf8")).toBe(before);
    if (scenario === "failed-content") {
        expect(result.json.exit_code).toBe(9);
        expect(result.json.agent_text).toContain("partial answer");
    }
    expect(calls()).toHaveLength(1);
});

test("explicit consult bypasses disabled automatic reviews", () => {
    const set = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-config.ts"), "set", "external_reviews", "disabled"], {env: env()});
    expect(set.exitCode, set.stderr.toString()).toBe(0);
    const automatic = runCli(["run", "--model", "fixture", "review"], "", {PARAX_CODEX_EXPLICIT: "0"});
    expect(automatic.exitCode).toBe(1);
    expect(automatic.json).toMatchObject({mode: "review", status: "unavailable", reason: expect.stringContaining("parax config set external_reviews enabled")});
    expect(calls()).toHaveLength(0);
    const explicit = runCli(["run", "consult"], "question", {CODEX_API_KEY: "fixture"});
    expect(explicit.exitCode).toBe(0);
    expect(explicit.json.status).toBe("ok");
    expect(calls()).toHaveLength(1);
});

test("a broken routing database stops both automatic review and explicit consult", () => {
    mkdirSync(join(home, ".parax"));
    writeFileSync(join(home, ".parax/parax.db"), "broken");
    for (const [mode, explicit] of [["review", "0"], ["consult", "1"]] as const) {
        const result = runCli(["run", mode], "question", {PARAX_CODEX_EXPLICIT: explicit, CODEX_API_KEY: "fixture"});
        expect(result.exitCode).toBe(1);
        expect(result.json).toMatchObject({agent: null, mode, status: "unavailable", session_saved: false,
            exit_code: 1, reason: expect.stringContaining("file is not a database")});
    }
    expect(calls()).toEqual([]);
});

test("environment keys neither reuse nor replace the login model cache", () => {
    writeFileSync(join(codexHome, "auth.json"), "{}");
    const cache = join(home, ".parax/.codex-model-probe");
    expect(runCli(["probe"]).json.model_status).toBe("MODEL_OK");
    const before = readFileSync(cache, "utf8");
    expect(runCli(["probe"], "", {CODEX_API_KEY: "A", FAKE_CODEX_SCENARIO: "model-rejected"}).json.model_status).toBe("MODEL_UNUSABLE");
    expect(runCli(["probe"], "", {OPENAI_API_KEY: "B"}).json.model_status).toBe("MODEL_OK");
    expect(readFileSync(cache, "utf8")).toBe(before);
    expect(calls()).toHaveLength(3);
});

test("unborn and detached checkouts save their actual branch labels", () => {
    const head = git("rev-parse", "HEAD");
    git("checkout", "--orphan", "empty");
    for (const branch of ["empty", "HEAD"]) {
        if (branch === "HEAD") {
            git("checkout", "--detach", head);
        }
        const result = runCli(["run", "consult"], "question", {CODEX_API_KEY: "fixture", CODEX_SAVE_SESSION: "1"});
        expect(result.json.session_saved).toBe(true);
        expect(JSON.parse(readFileSync(sessionFile(), "utf8")).branch).toBe(branch);
    }
});

test.each(["--typo", "-z"])("rejects unknown option %s before execution", (flag) => {
    const result = runCli(["run", "review", "high", flag], "", {CODEX_API_KEY: "fixture"});
    expect(result.exitCode).toBe(1);
    expect(result.json.reason).toContain(flag);
    expect(result.json.mode).toBe("review");
    expect(calls()).toHaveLength(0);
});

test.each(["0", "-5", "Infinity"])("rejects invalid timeout %s before executing", (value) => {
    const result = runCli(["run", "consult"], "", {CODEX_API_KEY: "fixture", CODEX_TIMEOUT_MS: value});
    expect(result.exitCode).toBe(1);
    expect(result.json.reason).toContain("CODEX_TIMEOUT_MS");
    expect(calls()).toHaveLength(0);
});

test("a retry error followed by a complete answer recovers", () => {
    const result = replay([{type: "error", message: "reconnecting"},
        {type: "item.completed", item: {type: "agent_message", text: "Recovered"}}, {type: "turn.completed"}]);
    expect(result.json).toMatchObject({status: "ok", agent_text: "Recovered"});
});

test("detect ignores upstream-only changes and includes untracked files", () => {
    git("branch", "topic");
    writeFileSync(join(repo, "upstream"), "upstream");
    git("add", "upstream");
    git("commit", "-qm", "upstream");
    git("checkout", "topic");
    expect(runCli(["detect"]).json.diff_exists).toBe(false);
    writeFileSync(join(repo, "local"), "untracked");
    expect(runCli(["detect"]).json.diff_exists).toBe(true);
    expect(runCli(["detect"], "", {REPO_ROOT: home}).json.reason).toContain("not a git repository");
});


test.each(["", undefined])("uses the system home when HOME is %j", (value) => {
    const preload = join(sandbox, "system-home.ts");
    writeFileSync(preload, `import {mock} from "bun:test"; import os from "node:os";
mock.module("node:os", () => ({...os, homedir: () => ${JSON.stringify(home)}}));`);
    writeFileSync(join(codexHome, "auth.json"), "{}");
    const result = Bun.spawnSync([process.execPath, "--preload", preload, ...CLI, "probe"], {cwd: repo,
        env: {...env(), HOME: value, CODEX_HOME: "  ", PARAX_STATE_ROOT: undefined}, stdout: "pipe", stderr: "pipe"});
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(JSON.parse(result.stdout.toString()).model_status).toBe("MODEL_OK");
    expect(existsSync(join(home, ".parax/.codex-model-probe"))).toBe(true);
    expect(existsSync(join(repo, ".parax"))).toBe(false);
});

test("a relative state root reports a probe error and prevents pointer publication", () => {
    const extra = {CODEX_API_KEY: "fixture", PARAX_STATE_ROOT: "relative", CODEX_SAVE_SESSION: "1"};
    const probe = runCli(["probe"], "", extra);
    expect(probe.exitCode).toBe(4);
    const failure = {agent: null, status: "unavailable", session_saved: false, reason: "ParaX state root must be absolute"};
    expect(probe.json).toMatchObject({...failure, available: false, exitCode: 4, exit_code: 4});
    const run = runCli(["run", "consult"], "question", extra);
    expect(run.exitCode).toBe(1);
    expect(run.json).toMatchObject({...failure, exit_code: 1});
    expect(run.json.exitCode).toBeUndefined();
    expect(calls()).toEqual([]);
    expect(existsSync(join(repo, "relative"))).toBe(false);
});

test.each([["runtime-auth", "auth_failed", "401"], ["timeout", "timeout", "100ms"],
    ["terminal-failure", "failed", "stream ended early"]])("imagegen reports %s", (scenario, status, reason) => {
    const result = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-design.ts"), "imagegen", "--brief", "fixture", "--output", join(repo, "out.png")],
        {cwd: repo, env: env({CODEX_API_KEY: "fixture", FAKE_CODEX_SCENARIO: scenario!, CODEX_TIMEOUT_MS: scenario === "timeout" ? "100" : "1000"}), stdout: "pipe"});
    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout.toString())).toMatchObject({status, image_path: null, reason: expect.stringContaining(reason!)});
});


test("an empty retry answer does not recover a partial response", () => {
    const result = replay([{type: "item.completed", item: {type: "agent_message", text: "Partial"}},
        {type: "error", message: "interrupted"}, {type: "item.completed", item: {type: "agent_message", text: "  "}}, {type: "turn.completed"}]);
    expect(result.exitCode).toBe(1);
    expect(result.json).toMatchObject({status: "failed", reason: "interrupted"});
});

test("detect uses the local counterpart of a dangling origin HEAD", () => {
    git("branch", "trunk");
    git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
    writeFileSync(join(repo, "README.md"), "changed");
    git("add", "README.md");
    git("commit", "-qm", "changed");
    expect(runCli(["detect"]).json.diff_exists).toBe(true);
});

test("imagegen rejects a regular file as its output parent before invoking the model", () => {
    const result = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-design.ts"), "imagegen", "--brief", "fixture", "--output", join(repo, "README.md/out.png")],
        {cwd: repo, env: env({CODEX_API_KEY: "fixture"}), stdout: "pipe"});
    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout.toString()).reason).toContain("not a directory");
    expect(calls()).toHaveLength(0);
});


test("a generic terminal failure retains the earlier authentication error", () => {
    const result = replay([{type: "error", message: "401 Unauthorized"}, {type: "turn.failed", error: {message: "retry exhausted"}}]);
    expect(result.json).toMatchObject({status: "auth_failed", auth_failed: true});
});

test("detect reports a broken index even with committed changes", () => {
    git("checkout", "-qb", "topic");
    writeFileSync(join(repo, "README.md"), "feature");
    git("add", "README.md");
    git("commit", "-qm", "feature");
    writeFileSync(join(repo, ".git/index"), "broken");
    const result = runCli(["detect"]);
    expect(result.exitCode).toBe(1);
    expect(result.json.reason).toContain("index file smaller than expected");
});


test("a generic terminal event preserves the first unresolved model rejection", () => {
    const result = replay([{type: "error", message: "unsupported model"}, {type: "turn.failed", error: {message: "request failed"}}]);
    expect(result.json).toMatchObject({status: "failed", reason: "unsupported model"});
});


test("an interrupted resume reports the missing thread alongside the partial answer", () => {
    const before = seedSession();
    const result = runCli(["resume", SESSION_ID], FOLLOW_UP, {CODEX_API_KEY: "fixture", CODEX_SAVE_SESSION: "1",
        FAKE_CODEX_SCENARIO: "missing-completion", FAKE_SESSION_ID: ""});
    expect(result.exitCode).toBe(1);
    expect(result.json).toMatchObject({status: "failed", session_saved: false, agent_text: expect.stringContaining("fixture completed")});
    expect(result.json.reason).toContain("missing turn.completed");
    expect(result.json.reason).toContain("resume session ID not verified");
    expect(readFileSync(sessionFile(), "utf8")).toBe(before);
});

test("imagegen returns JSON without executing when the deadline is invalid", () => {
    const result = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-design.ts"), "imagegen", "--brief", "fixture", "--output", join(repo, "out.png")],
        {cwd: repo, env: env({CODEX_API_KEY: "fixture", CODEX_TIMEOUT_MS: "Infinity"}), stdout: "pipe"});
    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout.toString())).toMatchObject({status: "failed", image_path: null, reason: expect.stringContaining("CODEX_TIMEOUT_MS")});
    expect(calls()).toHaveLength(0);
});


test("a completed stream followed by nonzero exit preserves the earlier JSONL failure", () => {
    for (const [message, status, diagnostic] of [
        ["401 Unauthorized: invalid_api_key", "auth_failed", "401 Unauthorized: invalid_api_key"],
        ["HTTP 401: Unauthorized", "auth_failed", "401 Unauthorized"],
        ["exceeded retry limit, last status: 401", "auth_failed", "401: exceeded retry limit"],
        ["unsupported model: fixture", "failed", "unsupported model: fixture"],
    ] as const) {
        const overrides = {CODEX_API_KEY: "fixture-secret", FAKE_CODEX_SCENARIO: "failed-content",
            FAKE_PRIOR_ERROR: status === "auth_failed" ? `${message} (key=fixture-secret)` : message};
        const expected = {status, exit_code: 9, reason: expect.stringContaining(diagnostic)};
        const text = runCli(["run", "consult"], "question", overrides);
        expect(text.exitCode).toBe(1);
        expect(text.json).toMatchObject({...expected, agent_text: expect.stringContaining("partial answer"), stderr_tail: null});
        expect(text.stdout).not.toContain("fixture-secret");
        const image = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-design.ts"), "imagegen", "--brief", "fixture", "--output", join(repo, "out.png")],
            {cwd: repo, env: env(overrides), stdout: "pipe"});
        expect(image.exitCode).toBe(1);
        expect(JSON.parse(image.stdout.toString())).toMatchObject({...expected, image_path: null, stderr_tail: null});
        expect(image.stdout.toString()).not.toContain("fixture-secret");
        expect(runCli(["run", "consult"], "question", {...overrides, FAKE_CODEX_SCENARIO: "ok"}).json)
            .toMatchObject({status: "ok", auth_failed: false, exit_code: 0, reason: "ok"});
    }
});
