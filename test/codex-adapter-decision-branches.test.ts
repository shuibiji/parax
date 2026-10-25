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
import {appendFileSync} from "node:fs";

const args = process.argv.slice(2);
const scenario = process.env.FAKE_CODEX_SCENARIO ?? "ok";
if (args[0] === "--version") {
    console.log(scenario === "version-bad" ? "codex-cli 0.120.1" : "codex-cli 1.0.0");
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

    test("a known-bad Codex release emits version_bad without starting a turn", () => {
        writeFileSync(join(codexHome, "auth.json"), "{}\n");
        const result = runCli(
            ["run", "consult", "low"],
            "question",
            {FAKE_CODEX_SCENARIO: "version-bad"},
        );
        expect(result.exitCode).toBe(1);
        expect(result.json["status"]).toBe("version_bad");
        expect(result.json["reason"]).toContain("0.120.1");
        expect(calls()).toEqual([]);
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
