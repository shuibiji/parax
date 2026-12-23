/**
 * @fileoverview 验证真实 Codex 会话跨生产保存和恢复边界保持连续
 */
import {randomUUID} from "node:crypto";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {afterAll, describe, expect, test} from "bun:test";

import {reportCodexAuthBoundary} from "./helpers/autoplan-dual-voice.ts";
import {runCodexAdapter, type CodexResult} from "./helpers/codex-real.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval,
} from "./helpers/e2e-fixture.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";

const ROOT = join(import.meta.dir, "..");
const TEMP_ROOT = process.env["CLAUDE_JOB_DIR"]
    ? join(process.env["CLAUDE_JOB_DIR"]!, "tmp")
    : tmpdir();
const collector = createEvalCollector("codex");
const periodic = evalsEnabled("periodic") && process.env["PARAX_EVALS_CODEX"] === "1"
    ? describe
    : describe.skip;

interface ContinuityResult extends CodexResult {
    session_saved?: boolean;
    exit_code?: number;
}

interface CapturedCall {
    args: string[];
    cwd: string;
    stdin: string;
}

/**
 * 把本轮实际模型和供应商路由写入测试专用的 Codex 主目录
 * @param source 当前 Codex 主目录
 * @param target 隔离的 Codex 主目录
 * @param override 用户指定的评测模型
 */
function installTestRoute(source: string, target: string, override?: string): void {
    const file = join(source, "config.toml");
    const config = existsSync(file) ? Bun.TOML.parse(readFileSync(file, "utf8")) as Record<string, unknown> : {};
    const provider = config.model_provider as string | undefined;
    const providers = config.model_providers as Record<string, Record<string, unknown> & {env_key?: string; env_http_headers?: Record<string, string>}> | undefined;
    const selected = provider ? providers?.[provider] : undefined;
    const lines: string[] = [];
    /**
     * 以点分键写入选定的路由配置
     * @param key 配置键路径
     * @param value 配置值
     */
    function append(key: string, value: unknown): void {
        if (value && typeof value === "object" && !Array.isArray(value)) {
            for (const [name, child] of Object.entries(value)) {
                append(`${key}.${JSON.stringify(name)}`, child);
            }
        } else if (value !== undefined) {
            lines.push(`${key} = ${JSON.stringify(value)}`);
        }
    }
    append("model", override ?? config.model);
    append("model_provider", provider);
    if (provider && selected) {
        for (const key of ["name", "base_url", "wire_api", "env_key", "env_http_headers", "requires_openai_auth", "supports_websockets"]) {
            append(`model_providers.${JSON.stringify(provider)}.${key}`, selected[key]);
        }
    }
    if (lines.length) {
        writeFileSync(join(target, "config.toml"), lines.join("\n") + "\n", {mode: 0o600});
    }
}

/**
 * 在夹具仓库运行 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    expect(result.status, result.stderr).toBe(0);
    return (result.stdout ?? "").trim();
}

/**
 * 写入转发真实 Codex 并记录调用的包装脚本
 * @param path 包装脚本路径
 * @param realCodex 真实 Codex 可执行文件路径
 * @param callsPath 调用记录路径
 * @param newRawPath 新会话原始事件路径
 * @param resumeRawPath 恢复会话原始事件路径
 */
function writeCapturingCodex(
    path: string,
    realCodex: string,
    callsPath: string,
    newRawPath: string,
    resumeRawPath: string,
): void {
    writeFileSync(path, `#!${process.execPath}
import {appendFileSync} from "node:fs";

const args = process.argv.slice(2);
if (args[0] === "--version") {
    const child = Bun.spawnSync([${JSON.stringify(realCodex)}, ...args], {
        stdin: "ignore", stdout: "pipe", stderr: "pipe", env: process.env,
    });
    process.stdout.write(child.stdout);
    process.stderr.write(child.stderr);
    process.exit(child.exitCode);
}
const stdin = await Bun.stdin.text();
appendFileSync(${JSON.stringify(callsPath)}, JSON.stringify({args, cwd: process.cwd(), stdin}) + "\\n");
const child = Bun.spawnSync([${JSON.stringify(realCodex)}, ...args], {
    stdin: Buffer.from(stdin), stdout: "pipe", stderr: "pipe", env: process.env,
});
const rawPath = args.includes("resume")
    ? ${JSON.stringify(resumeRawPath)}
    : ${JSON.stringify(newRawPath)};
appendFileSync(rawPath, child.stdout);
process.stdout.write(child.stdout);
process.stderr.write(child.stderr);
process.exit(child.exitCode);
`);
    chmodSync(path, 0o755);
}

/**
 * 读取 JSONL 事件
 * @param path JSONL 文件路径
 * @returns 事件列表
 */
function jsonLines(path: string): Array<Record<string, unknown>> {
    return readFileSync(path, "utf8").split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/**
 * 提取完成的命令执行事件
 * @param events 原始事件列表
 * @returns 命令执行事件
 */
function commandExecutions(events: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
    return events.flatMap((event) => {
        if (event["type"] !== "item.completed") {
            return [];
        }
        const item = event["item"];
        return item && typeof item === "object" && !Array.isArray(item) &&
            (item as Record<string, unknown>)["type"] === "command_execution"
            ? [item as Record<string, unknown>]
            : [];
    });
}

periodic("real Codex production continuity", () => {
    test("new session saves a pointer and resume receives only the follow-up delta", () => {
        mkdirSync(TEMP_ROOT, {recursive: true});
        const sandbox = mkdtempSync(join(TEMP_ROOT, "parax-codex-continuity-"));
        const logDir = `${sandbox}-logs`;
        let evidenceRecorded = false;
        try {
            const home = join(sandbox, "home");
            const codexHome = join(home, ".codex");
            const repo = join(sandbox, "repo");
            const captureBin = join(sandbox, "bin");
            const callsPath = join(logDir, "calls.jsonl");
            const newRawPath = join(logDir, "new-session.ndjson");
            const resumeRawPath = join(logDir, "resume.ndjson");
            for (const dir of [home, codexHome, repo, captureBin, logDir]) {
                mkdirSync(dir, {recursive: true});
            }

            const sourceCodexHome = process.env.CODEX_HOME?.trim() || join(homedir(), ".codex");
            installTestRoute(sourceCodexHome, codexHome, evalsModel());
            const key = process.env.CODEX_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim() || "";
            const linkedAuth = join(codexHome, "auth.json");
            let login: {sourceAuth: string; sourceAuthMtimeMs: number} | undefined;
            if (!key) {
                const sourceAuth = join(sourceCodexHome, "auth.json");
                expect(existsSync(sourceAuth), `Codex login is required: ${sourceAuth}`).toBe(true);
                login = {sourceAuth, sourceAuthMtimeMs: statSync(sourceAuth).mtimeMs};
                symlinkSync(sourceAuth, linkedAuth);
            }
            const realCodex = Bun.which("codex");
            expect(realCodex, "codex executable is required for this periodic test").not.toBeNull();

            const captureCodex = join(captureBin, "codex");
            writeCapturingCodex(
                captureCodex,
                realCodex!,
                callsPath,
                newRawPath,
                resumeRawPath,
            );

            git(repo, "init", "-q", "-b", "main");
            git(repo, "config", "user.name", "parax continuity test");
            git(repo, "config", "user.email", "continuity@parax.test");
            git(repo, "remote", "add", "origin", "https://example.com/parax/codex-continuity.git");
            writeFileSync(join(repo, "README.md"), "continuity fixture\n");
            git(repo, "add", "README.md");
            git(repo, "commit", "-q", "-m", "fixture");
            git(repo, "checkout", "-q", "-b", "feature/continuity");

            const marker = `memory-${randomUUID().replaceAll("-", "").slice(0, 16)}`;
            const newPrompt = [
                `Remember this exact value for the next turn: ${marker}.`,
                "Run the shell command `pwd` before answering so the raw event stream contains command evidence.",
                "Then return exactly NEW_SESSION_READY.",
            ].join("\n");
            const followUp = [
                "Return exactly CONTINUITY_TOKEN=<the exact value I asked you to remember in the previous turn>.",
                "Do not inspect repository files and do not run a command.",
            ].join("\n");
            expect(followUp).not.toContain(marker);

            const env = {
                HOME: home, TMPDIR: sandbox, PARAX_PROJECT_SLUG: "codex-continuity",
                CODEX_HOME: codexHome,
                PARAX_STATE_ROOT: join(home, ".parax"),
                XDG_CACHE_HOME: join(sandbox, "xdg-cache"),
                XDG_CONFIG_HOME: join(sandbox, "xdg-config"),
                CODEX_API_KEY: key,
                OPENAI_API_KEY: "",
                CODEX_SAVE_SESSION: "1",
                PARAX_CODEX_EXPLICIT: "1",
                CODEX_TIMEOUT_MS: "240000",
                PATH: `${captureBin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
            };
            const checkoutBefore = checkoutStateSnapshot(ROOT);
            const fixtureHead = git(repo, "rev-parse", "HEAD");
            const startedAt = Date.now();
            let failure: unknown;
            let newResult: ContinuityResult | null = null;
            let resumeResult: ContinuityResult | null = null;

            try {
                process.stderr.write("\n  [codex-continuity:new] starting real Codex turn\n");
                newResult = runCodexAdapter(
                    ROOT,
                    repo,
                    env,
                    ["run", "consult", "low"],
                    newPrompt,
                ) as ContinuityResult;
                process.stderr.write(
                    `\n  [codex-continuity:new] status=${newResult.status} session=${newResult.session_id}\n`,
                );
                expect(newResult.status, newResult.reason).toBe("ok");
                expect(newResult.session_saved).toBe(true);
                expect(newResult.session_id ?? "").toMatch(
                    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
                );
                const sessionId = newResult.session_id!;
                expect(newResult.trace ?? "").toMatch(/\[codex ran\][^\n]*pwd/);

                const pointerPath = join(env.PARAX_STATE_ROOT, "projects", env.PARAX_PROJECT_SLUG, "codex-session.json");
                const pointerAfterNew = JSON.parse(readFileSync(pointerPath, "utf8")) as Record<string, unknown>;
                expect(pointerAfterNew).toEqual(expect.objectContaining({
                    session_id: newResult.session_id,
                    branch: "feature/continuity",
                }));
                expect(new Date(String(pointerAfterNew["saved_at"])).toString()).not.toBe("Invalid Date");

                process.stderr.write("  [codex-continuity:resume] starting real Codex turn\n");
                resumeResult = runCodexAdapter(
                    ROOT,
                    repo,
                    env,
                    ["resume", sessionId, "medium"],
                    followUp,
                ) as ContinuityResult;
                process.stderr.write(
                    `  [codex-continuity:resume] status=${resumeResult.status} session=${resumeResult.session_id}\n`,
                );
                expect(resumeResult.status, resumeResult.reason).toBe("ok");
                expect(resumeResult.session_id).toBe(sessionId);
                expect(resumeResult.session_saved).toBe(true);
                expect(resumeResult.agent_text ?? "").toContain(`CONTINUITY_TOKEN=${marker}`);

                const captured = jsonLines(callsPath) as unknown as CapturedCall[];
                expect(captured).toHaveLength(2);
                expect(captured[0]!.args).toEqual(["exec", "-", "-C", repo, "-s", "read-only", "-c", 'web_search="cached"', "--json", "-c", 'model_reasoning_effort="low"']);
                expect(captured[0]!.stdin).toBe(newPrompt);
                expect(captured[1]!.stdin).toBe(followUp);
                expect(captured[1]!.stdin).not.toContain(marker);
                expect(captured[1]!.cwd).toBe(repo);
                expect(captured[1]!.args).toEqual([
                    "exec",
                    "resume",
                    sessionId,
                    "-",
                    "-c",
                    'sandbox_mode="read-only"',
                    "-c",
                    'web_search="cached"',
                    "--json", "-c", 'model_reasoning_effort="medium"',
                ]);

                const newEvents = jsonLines(newRawPath);
                const resumeEvents = jsonLines(resumeRawPath);
                expect(newEvents.some((event) => event["type"] === "thread.started")).toBe(true);
                expect(resumeEvents.some((event) => event["type"] === "thread.started")).toBe(true);
                const commands = commandExecutions(newEvents);
                expect(commands.length).toBeGreaterThan(0);
                expect(commands.some((event) => String(event["command"] ?? "").includes("pwd"))).toBe(true);

                const pointerAfterResume = JSON.parse(readFileSync(pointerPath, "utf8")) as Record<string, unknown>;
                expect(pointerAfterResume["session_id"]).toBe(sessionId);
                expect(pointerAfterResume["branch"]).toBe("feature/continuity");
                expect(git(repo, "rev-parse", "HEAD")).toBe(fixtureHead);
                expect(git(repo, "status", "--porcelain=v1")).toBe("");
            } catch (error) {
                failure = error;
            } finally {
                failure = captureFinalizationFailure(failure, () => {
                    const checkoutAfter = checkoutStateSnapshot(ROOT);
                    if (login) {
                        reportCodexAuthBoundary({linkedAuth, ...login});
                    } else {
                        expect(existsSync(linkedAuth)).toBe(false);
                    }
                    expect(checkoutAfter).toEqual(checkoutBefore);
                });
                recordEval(collector, {
                    name: "Codex new session resumes with delta only",
                    suite: "codex continuity",
                    passed: failure === undefined,
                    result: {
                        costUsd: 0,
                        duration: Date.now() - startedAt,
                        turnsUsed: [newResult, resumeResult].filter(Boolean).length,
                        usageReported: false,
                        exitReason: failure === undefined ? "success" : "assertion_failed",
                        model: "local-codex-cli",
                        toolCalls: commandExecutions(
                            existsSync(newRawPath) ? jsonLines(newRawPath) : [],
                        ).map(() => ({tool: "command_execution"})),
                    },
                    transcriptDir: logDir,
                    ...(failure === undefined ? {} : {
                        error: failure instanceof Error ? failure.message : String(failure),
                    }),
                });
                evidenceRecorded = collector !== null;
            }
            if (failure !== undefined) {
                throw failure;
            }
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
            if (!evidenceRecorded) {
                rmSync(logDir, {recursive: true, force: true});
            }
        }
    }, 660_000);
});

afterAll(() => finalizeEvalCollector(collector));
