/**
 * @fileoverview 付费验证 StopFailure 通过生产 Hook 恢复同一个真实 Claude 会话
 */
import {randomUUID} from "node:crypto";
import {copyFileSync, existsSync, readFileSync, readdirSync, rmSync} from "node:fs";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {join} from "node:path";
import {afterAll, describe, expect, test} from "bun:test";

import {
    cancelClaudeRecovery,
    readClaudeRecoverySession,
    recoveryPaths,
} from "../lib/recovery/claude-recovery.ts";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {
    getHermeticDirs,
    hermeticChildEnv,
} from "./helpers/hermetic-env.ts";
import {
    runSkill,
    type SkillRunResult,
} from "./helpers/session-runner.ts";

const ROOT = join(import.meta.dir, "..");
const WINDOWS = process.platform === "win32";
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

/**
 * Hook 子进程结果
 */
interface HookResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}

/**
 * Claude JSON 输出中的恢复结果
 */
interface RecoveryOutput {
    session_id?: unknown;
    result?: unknown;
    total_cost_usd?: unknown;
    num_turns?: unknown;
}

/**
 * 从真实 Claude 转录中读取会话编号
 * @param result 初始 Claude 运行结果
 * @returns Claude 会话编号
 */
function sessionId(result: SkillRunResult): string {
    for (const event of result.transcript.toReversed()) {
        const value = event["session_id"];
        if (typeof value === "string" && /^[0-9a-f-]{16,}$/i.test(value)) {
            return value;
        }
    }
    throw new Error("Real Claude output did not report a reusable session ID");
}

/**
 * 在 Claude 配置目录中定位指定会话的转录文件
 * @param root Claude 项目转录根目录
 * @param id Claude 会话编号
 * @returns 转录文件路径
 */
function findTranscript(root: string, id: string): string {
    const expected = `${id}.jsonl`;
    const visit = (directory: string): string | null => {
        if (!existsSync(directory)) {
            return null;
        }
        for (const entry of readdirSync(directory, {withFileTypes: true})) {
            const path = join(directory, entry.name);
            if (entry.isSymbolicLink()) {
                continue;
            }
            if (entry.isDirectory()) {
                const nested = visit(path);
                if (nested) {
                    return nested;
                }
            } else if (entry.name === expected) {
                return path;
            }
        }
        return null;
    };
    const path = visit(root);
    if (!path) {
        throw new Error(`Claude transcript not found for session ${id}`);
    }
    return path;
}

/**
 * 执行生产恢复 Hook
 * @param hook Hook 可执行文件
 * @param cwd 会话工作目录
 * @param env 隔离环境
 * @param input Hook 输入
 * @returns Hook 退出状态和输出
 */
function runHook(
    hook: string,
    cwd: string,
    env: Readonly<Record<string, string>>,
    input: Record<string, unknown>,
): HookResult {
    const args = WINDOWS ? [process.env.ComSpec!, "/d", "/s", "/c", `""${hook}""`] : [hook];
    const child = Bun.spawnSync(args, {
        windowsVerbatimArguments: WINDOWS,
        timeout: 20_000,
        cwd,
        env,
        stdin: Buffer.from(JSON.stringify(input)),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

/**
 * 等待恢复状态满足条件
 * @param predicate 完成条件
 * @param label 等待内容
 */
async function waitFor(predicate: () => boolean, label: string): Promise<void> {
    const deadline = Date.now() + 360_000;
    while (Date.now() < deadline) {
        if (predicate()) {
            return;
        }
        await Bun.sleep(100);
    }
    throw new Error(`Timed out waiting for ${label}`);
}

/**
 * 解析恢复进程写入的 Claude JSON 输出
 * @param text 恢复日志正文
 * @returns 最后一条结构化恢复结果
 */
function recoveryOutput(text: string): RecoveryOutput {
    const rows = text.split("\n").flatMap((line) => {
        try {
            return [JSON.parse(line) as RecoveryOutput];
        } catch {
            return [];
        }
    });
    const output = rows.at(-1);
    if (!output) {
        throw new Error(`Recovery worker log did not contain Claude JSON output: ${text.trim().slice(-500)}`);
    }
    return output;
}

periodic("real Claude StopFailure recovery", () => {
    test("manual StopFailure resumes the same session and persists the recovered reply", async () => {
        const token = `RECOVERY_RESUMED_${randomUUID()}`;
        const dirs = getHermeticDirs("operator");
        const stateRoot = join(dirs.stateRoot, `claude-recovery-${randomUUID()}`);
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "implement",
            runtimePaths: ["bin", "hooks", "hosts", "lib", "scripts/host-config.ts", "scripts/models.ts"],
            fixtures: {"README.md": "Recovery fixture\n"},
            tmpPrefix: "parax-e2e-claude-recovery-",
        });
        const hook = join(fx.root, "hooks", "claude", WINDOWS ? "recovery-hook.cmd" : "recovery-hook");
        let initial: SkillRunResult | null = null;
        let id = "";
        let workerCost = 0;
        let workerTurns = 0;
        let recoveryEnv: Record<string, string> | null = null;
        let failure: unknown;

        try {
            initial = await runSkill({
                prompt: [
                    "This is a controlled recovery test. Do not use tools.",
                    "Reply exactly INITIAL_SESSION_READY now.",
                    `If a later turn asks you to continue after an API interruption, reply exactly ${token}.`,
                ].join(" "),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: [],
                disallowedTools: ["Agent", "Bash", "Edit", "Write", "WebFetch", "WebSearch"],
                maxTurns: 2,
                timeout: 360_000,
                model: evalsModel(),
                permissionMode: "default",
                testName: "claude-recovery-initial",
                logDir: fx.logDir,
                env: {PARAX_STATE_ROOT: stateRoot},
                credentials: "operator",
            });
            expect(initial.exitReason, initial.output).toBe("success");
            expect(initial.toolCalls).toEqual([]);
            expect(initial.output.trim()).toBe("INITIAL_SESSION_READY");

            id = sessionId(initial);
            expect(existsSync(join(dirs.configDir, ".credentials.json"))).toBe(false);
            const transcript = findTranscript(join(dirs.configDir, "projects"), id);
            const before = readFileSync(transcript, "utf8").length;
            recoveryEnv = hermeticChildEnv(fx.root, {
                PARAX_STATE_ROOT: stateRoot,
                PARAX_CLAUDE_RECOVERY_DELAYS_MS: "0,0,0",
                PARAX_CLAUDE_RECOVERY_RUN_TIMEOUT_MS: "360000",
            }, {credentials: "operator"});
            const env = recoveryEnv;
            const common = {
                session_id: id,
                transcript_path: transcript,
                cwd: fx.root,
                permission_mode: "default",
            };

            const armed = runHook(hook, fx.root, env, {
                ...common,
                hook_event_name: "UserPromptExpansion",
                expansion_type: "slash_command",
                command_name: "parax:implement",
                command_args: "",
                command_source: "plugin",
                prompt: "/parax:implement",
            });
            expect(armed.exitCode, armed.stderr).toBe(0);
            expect(armed.stdout).toBe("");
            expect(readClaudeRecoverySession(id, env)).toMatchObject({
                sessionId: id,
                skill: "implement",
                status: "active",
                failures: 0,
            });

            const failed = runHook(hook, fx.root, env, {
                ...common,
                hook_event_name: "StopFailure",
                error: "server_error",
                last_assistant_message: "API Error",
            });
            expect(failed.exitCode, failed.stderr).toBe(0);
            expect(failed.stdout).toBe("");

            await waitFor(
                () => {
                    const session = readClaudeRecoverySession(id, env);
                    if (session?.status === "failed") {
                        throw new Error(session.lastError ?? "Claude recovery failed");
                    }
                    return session?.status === "resumed";
                },
                "real Claude recovery",
            );
            expect(readClaudeRecoverySession(id, env)).toMatchObject({
                sessionId: id,
                skill: "implement",
                status: "resumed",
                failures: 1,
                lastError: "server_error",
                worker: null,
            });

            const logPath = recoveryPaths(env, id).logFile!;
            const log = readFileSync(logPath, "utf8");
            const recovered = recoveryOutput(log);
            workerCost = typeof recovered.total_cost_usd === "number"
                ? recovered.total_cost_usd
                : 0;
            workerTurns = typeof recovered.num_turns === "number"
                ? recovered.num_turns
                : 0;
            expect(recovered.session_id).toBe(id);
            expect(recovered.result).toBe(token);
            const added = readFileSync(transcript, "utf8").slice(before).trim().split("\n").filter(Boolean).map((row) => JSON.parse(row));
            expect(added.some((row) => row.type === "assistant" && row.sessionId === id && Array.isArray(row.message?.content) &&
                row.message.content.some((block: {type?: string; text?: unknown} | null) =>
                    block?.type === "text" && typeof block.text === "string" && block.text.trim() === token))).toBe(true);
            process.stderr.write(
                `\n  [claude-recovery] session=${id} status=resumed `
                + `turns=${initial.turnsUsed + workerTurns} `
                + `cost=$${(initial.costUsd + workerCost).toFixed(3)}\n`,
            );
        } catch (error) {
            failure = error;
        } finally {
            let recoveryStateSafe = !id || !recoveryEnv;
            const env = recoveryEnv;
            if (id && env) {
                failure = captureFinalizationFailure(failure, () => {
                    if (readClaudeRecoverySession(id, env)) {
                        const cancelled = cancelClaudeRecovery(id, env);
                        if (!cancelled.cancelled) {
                            throw new Error(`Recovery cleanup failed: ${cancelled.reason}`);
                        }
                    }
                    recoveryStateSafe = true;
                });
                failure = captureFinalizationFailure(failure, () => {
                    const log = recoveryPaths(env, id).logFile;
                    if (log && existsSync(log)) {
                        copyFileSync(log, join(fx.logDir, "claude-recovery-worker.log"));
                    }
                });
            }
            if (recoveryStateSafe) {
                failure = captureFinalizationFailure(failure, () => rmSync(stateRoot, {recursive: true, force: true}));
            }
            failure = captureFinalizationFailure(failure, () => fx.cleanup());
            if (initial) {
                recordEval(collector, {
                    name: "real Claude StopFailure recovery",
                    suite: "Claude recovery",
                    passed: failure === undefined,
                    result: {
                        ...initial,
                        costUsd: initial.costUsd + workerCost,
                        turnsUsed: initial.turnsUsed + workerTurns,
                    },
                    transcriptDir: fx.logDir,
                    ...(failure === undefined ? {} : {error: String(failure)}),
                });
            }
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 660_000);
});

afterAll(() => finalizeEvalCollector(collector));
