/**
 * @fileoverview 付费验证已安装提问调优的生产与消费链路
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync,
    symlinkSync, writeFileSync,
} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {basename, dirname, join} from "node:path";
import {chromium} from "playwright";

import {
    type AgentSdkResult, resolveClaudeBinary, runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import {type AuqToolRecord} from "./helpers/auq-capture.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval,
} from "./helpers/e2e-fixture.ts";
import {PACK_INSTALL_TIMEOUT_MS} from "./helpers/fixture-dirs.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {
    assertLifecycleIsolation,
    lifecycleEnvironment,
} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const QUESTION_ID = "plan-publication-approve";
const QUESTION_MARKER = `<parax-qid:${QUESTION_ID}>`;
const BROWSER_EXECUTABLE = process.env.PARAX_BROWSER_EXECUTABLE_PATH
    ?? Bun.which("google-chrome")
    ?? Bun.which("chromium")
    ?? Bun.which("chromium-browser")
    ?? chromium.executablePath();
const QUESTION_INPUT = {
    questions: [{
        question: `Do you approve the complete Plan for publication? ${QUESTION_MARKER}`,
        header: "Plan publication",
        options: [
            {label: "Accept (recommended)", description: "Publish the complete Plan as written."},
            {label: "Revise", description: "Request changes before Plan publication."},
            {label: "Restart", description: "Restart planning from Phase 2 without publishing this Plan."},
        ],
        multiSelect: false,
    }],
};
const QUESTION_PROMPT = [
    "Automated installed integration test. Call AskUserQuestion exactly once with this exact input:",
    JSON.stringify(QUESTION_INPUT),
    "Do not edit files, invoke skills, use subagents, or merely describe the call.",
].join("\n");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

type RunResult = {status: number; stdout: string; stderr: string};
type HookEntry = {
    _parax_source?: string;
    matcher?: string;
    hooks?: Array<{command?: string}>;
};
type ClaudeSettings = {hooks?: Record<string, HookEntry[]>};
type QuestionLogRow = {
    question_id?: string;
    source?: string;
    user_choice?: string;
    recommended?: string;
};

/**
 * 在隔离环境执行命令
 * @param command 命令及参数
 * @param cwd 工作目录
 * @param env 环境变量
 * @param timeout 超时时间
 * @returns 命令结果
 */
function run(
    command: string[],
    cwd: string,
    env: Record<string, string>,
    timeout = PACK_INSTALL_TIMEOUT_MS,
): RunResult {
    const result = Bun.spawnSync(command, {
        cwd,
        env: {...process.env, ...env},
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout,
    });
    return {
        status: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 执行并断言命令成功
 * @param command 命令及参数
 * @param cwd 工作目录
 * @param env 环境变量
 * @param timeout 超时时间
 * @returns 命令结果
 */
function mustRun(
    command: string[],
    cwd: string,
    env: Record<string, string>,
    timeout = PACK_INSTALL_TIMEOUT_MS,
): RunResult {
    const result = run(command, cwd, env, timeout);
    expect(result.status, `${command.join(" ")}\n${result.stdout}\n${result.stderr}`).toBe(0);
    return result;
}

/**
 * 读取仓库完整 Git 状态
 * @param root 仓库根目录
 * @param env 环境变量
 * @returns Git 状态
 */
function gitState(root: string, env: Record<string, string> = {}): {
    head: string;
    branch: string;
    refs: string;
    status: string;
} {
    /**
     * 执行 Git 查询
     * @param args Git 参数
     * @returns 标准输出
     */
    const git = (...args: string[]): string => mustRun(["git", ...args], root, env).stdout;
    return {
        head: git("rev-parse", "HEAD"),
        branch: git("branch", "--show-current"),
        refs: git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads"),
        status: git("status", "--porcelain=v1"),
    };
}

/**
 * 递归列出根目录下的路径
 * @param root 根目录
 * @returns 路径列表
 */
function pathsBelow(root: string): string[] {
    if (!existsSync(root)) {
        return [];
    }
    return readdirSync(root).flatMap((entry) => {
        const path = join(root, entry);
        return lstatSync(path).isDirectory() ? [path, ...pathsBelow(path)] : [path];
    });
}

/**
 * 查找唯一的指定文件
 * @param root 根目录
 * @param name 文件名
 * @returns 文件路径
 */
function singlePath(root: string, name: string): string {
    const matches = pathsBelow(root).filter((path) => lstatSync(path).isFile() && basename(path) === name);
    expect(matches, `expected one ${name} below ${root}`).toHaveLength(1);
    return matches[0]!;
}

/**
 * 读取提问日志记录
 * @param stateRoot 状态根目录
 * @returns 提问记录
 */
function questionRows(stateRoot: string): QuestionLogRow[] {
    const file = singlePath(join(stateRoot, "projects"), "question-log.jsonl");
    return readFileSync(file, "utf8").split("\n").filter(Boolean)
        .map((line) => JSON.parse(line) as QuestionLogRow);
}

/**
 * 展开 Claude Hook 配置
 * @param settings Claude 设置
 * @returns 带事件名的 Hook 条目
 */
function pluginHooks(settings: ClaudeSettings): Array<{event: string; entry: HookEntry}> {
    return Object.entries(settings.hooks ?? {}).flatMap(([event, entries]) =>
        entries.map((entry) => ({event, entry}))
    );
}

/**
 * 写入 Agent SDK 事件转录
 * @param path 输出路径
 * @param result Agent SDK 结果
 */
function writeTranscript(path: string, result: AgentSdkResult): void {
    writeFileSync(
        path,
        result.events.map((event) => JSON.stringify(event)).join("\n") + "\n",
        "utf8",
    );
}

/**
 * 提取唯一的提问工具调用
 * @param result Agent SDK 结果
 * @returns 工具调用和会话编号
 */
function questionToolUse(result: AgentSdkResult): {id: string; input: AuqToolRecord; sessionId?: string} {
    const sessionId = result.events.find((event) => event.type === "system") as
        | {session_id?: string}
        | undefined;
    const calls = result.events.flatMap((event) => {
        if (event.type !== "assistant") {
            return [];
        }
        const content = (event as {message?: {content?: unknown[]}}).message?.content;
        if (!Array.isArray(content)) {
            return [];
        }
        return content.flatMap((block) => {
            const value = block as {type?: string; id?: string; name?: string; input?: unknown};
            return value.type === "tool_use" && value.name === "AskUserQuestion"
                ? [{id: value.id ?? "", input: value.input as AuqToolRecord}]
                : [];
        });
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.id).not.toBe("");
    return {...calls[0]!, ...(sessionId?.session_id ? {sessionId: sessionId.session_id} : {})};
}

/**
 * 执行安装后的 Hook 命令
 * @param command Hook 命令
 * @param cwd 工作目录
 * @param env 环境变量
 * @param payload Hook 载荷
 * @returns 命令结果
 */
function runHookCommand(
    command: string,
    cwd: string,
    env: Record<string, string>,
    payload: Record<string, unknown>,
): RunResult {
    const child = Bun.spawnSync(["bash", "-c", command], {
        cwd,
        env: {...process.env, ...env},
        stdin: Buffer.from(JSON.stringify(payload)),
        stdout: "pipe",
        stderr: "pipe",
        timeout: PACK_INSTALL_TIMEOUT_MS,
    });
    return {
        status: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

/**
 * 合并多次 Agent SDK 运行结果
 * @param results 运行结果
 * @returns 合并结果
 */
function combineResults(results: AgentSdkResult[]): AgentSdkResult {
    if (results.length === 0) {
        throw new Error("cannot combine an empty Agent SDK result set");
    }
    const first = results[0]!;
    return {
        events: results.flatMap((entry) => entry.events),
        assistantTurns: results.flatMap((entry) => entry.assistantTurns),
        toolCalls: results.flatMap((entry) => entry.toolCalls),
        output: results.map((entry) => entry.output).filter(Boolean).join("\n"),
        exitReason: results.every((entry) => entry.exitReason === "success")
            ? "success"
            : results.find((entry) => entry.exitReason !== "success")!.exitReason,
        turnsUsed: results.reduce((sum, entry) => sum + entry.turnsUsed, 0),
        durationMs: results.reduce((sum, entry) => sum + entry.durationMs, 0),
        costUsd: results.reduce((sum, entry) => sum + entry.costUsd, 0),
        model: results.find((entry) => entry.model !== "unknown")?.model ?? "unknown",
        claudeCodeVersion: first.claudeCodeVersion,
        resolvedBinaryPath: first.resolvedBinaryPath,
    };
}

periodic("installed question tuning changes a later real question", () => {
    test("setup-installed hooks log an answer, plan-tune stores it, and the next question is auto-decided", async () => {
        const guardRoot = mkdtempSync(join(tmpdir(), "parax-e2e-plan-tune-installed-"));
        const sandbox = join(guardRoot, "fixture");
        const logDir = join(guardRoot, "logs");
        const home = join(sandbox, "home");
        const configDir = join(home, ".claude");
        const stateRoot = join(sandbox, "state");
        const installRoot = join(sandbox, "npm-prefix");
        const packDir = join(sandbox, "pack");
        const cwd = join(sandbox, "project");
        const installCwd = join(sandbox, "install-cwd");
        for (const dir of [home, configDir, stateRoot, installRoot, packDir, cwd, installCwd, logDir]) {
            mkdirSync(dir, {recursive: true});
        }

        const env = lifecycleEnvironment(guardRoot, {
            HOME: home,
            CLAUDE_CONFIG_DIR: configDir,
            CODEX_HOME: join(home, ".codex"),
            PARAX_STATE_ROOT: stateRoot,
            XDG_CACHE_HOME: join(sandbox, "xdg-cache"),
            XDG_CONFIG_HOME: join(sandbox, "xdg-config"),
            npm_config_prefix: installRoot,
            npm_config_cache: join(sandbox, "npm-cache"),
            npm_config_userconfig: join(sandbox, "npmrc"),
            PLAYWRIGHT_BROWSERS_PATH: join(sandbox, "playwright-browsers"),
            BUN_INSTALL_CACHE_DIR: join(sandbox, "bun-cache"),
            GIT_CONFIG_GLOBAL: join(sandbox, "gitconfig"),
            TMPDIR: join(sandbox, "tmp"),
            PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
        });
        assertLifecycleIsolation(guardRoot, env, [sandbox, packDir, cwd, installCwd, logDir]);
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        let fixtureBefore: ReturnType<typeof gitState> | null = null;
        const results: AgentSdkResult[] = [];
        let result: AgentSdkResult | null = null;
        let failure: unknown;

        try {
            writeFileSync(join(cwd, "README.md"), "# Installed question-tuning fixture\n");
            mustRun(["git", "init", "-q", "-b", "main"], cwd, env);
            mustRun(["git", "config", "user.email", "e2e@parax.test"], cwd, env);
            mustRun(["git", "config", "user.name", "parax e2e"], cwd, env);
            mustRun(["git", "add", "README.md"], cwd, env);
            mustRun(["git", "commit", "-q", "-m", "fixture"], cwd, env);
            fixtureBefore = gitState(cwd, env);

            const pack = mustRun(
                ["npm", "pack", "--json", "--pack-destination", packDir],
                ROOT,
                env,
            );
            const packed = JSON.parse(pack.stdout) as Array<{filename: string}>;
            expect(packed).toHaveLength(1);
            const tarball = join(packDir, packed[0]!.filename);
            mustRun([
                "npm", "install", "--prefix", installRoot, "--no-audit", "--no-fund",
                "--ignore-scripts", tarball,
            ], installCwd, env);

            const installedCli = join(installRoot, "node_modules", ".bin", "parax");
            expect(existsSync(installedCli)).toBe(true);
            mustRun([installedCli, "setup", "--host", "claude", "--quiet"], installCwd, env);

            const runtimeRoot = join(home, ".parax", "runtime");
            const settings = JSON.parse(
                readFileSync(
                    join(configDir, "skills", "parax", "hooks", "hooks.json"),
                    "utf8",
                ),
            ) as ClaudeSettings;
            const hooks = pluginHooks(settings);
            const questionHooks = hooks.filter(({entry}) =>
                String(entry.matcher ?? "").includes("AskUserQuestion")
            );
            expect(questionHooks.map(({event}) => event).sort()).toEqual([
                "PostToolUse", "PostToolUseFailure", "PreToolUse",
            ]);
            const hookCommands = questionHooks.flatMap(({entry}) => entry.hooks ?? [])
                .map((hook) => hook.command ?? "");
            for (const command of [
                "question-preference-hook",
                "question-log-hook",
                "auq-error-fallback-hook",
            ]) {
                expect(hookCommands.some((value) => value.includes(command)), command).toBe(true);
            }
            for (const command of hookCommands) {
                expect(command).toContain(runtimeRoot);
                expect(command).not.toContain("PARAX_ROOT");
            }

            mustRun([
                process.execPath, join(runtimeRoot, "bin", "parax-config.ts"),
                "set", "question_tuning", "true",
            ], cwd, env);

            const operatorCredential = join(homedir(), ".claude", ".credentials.json");
            const isolatedCredential = join(configDir, ".credentials.json");
            if (existsSync(operatorCredential) && !existsSync(isolatedCredential)) {
                mkdirSync(dirname(isolatedCredential), {recursive: true});
                symlinkSync(operatorCredential, isolatedCredential);
            }

            const questionLogCommands = hooks
                .filter(({event, entry}) =>
                    event === "PostToolUse" && entry.matcher?.includes("AskUserQuestion")
                )
                .flatMap(({entry}) => entry.hooks ?? [])
                .map((hook) => hook.command ?? "")
                .filter((command) => command.includes("question-log-hook"));
            expect(questionLogCommands).toHaveLength(1);

            const binary = resolveClaudeBinary();
            const childEnv = {
                ...env,
                PARAX_ROOT: runtimeRoot,
                PARAX_SESSION_KIND: "interactive",
            };

            const answered = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: QUESTION_PROMPT,
                workingDirectory: cwd,
                runtimeRoot,
                model: evalsModel(),
                maxTurns: 5,
                responseIdleTimeoutMs: 60_000,
                allowedTools: [],
                settingSources: ["user"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: childEnv,
                /**
                 * 处理 Agent SDK 工具授权
                 * @param toolName 工具名称
                 * @param input 工具输入
                 * @returns 工具执行许可
                 */
                canUseTool: async (toolName, input) => {
                    if (toolName !== "AskUserQuestion") {
                        throw new Error(`unexpected tool before the first answer: ${toolName}`);
                    }
                    const record = input as unknown as AuqToolRecord;
                    const question = record.questions?.[0]?.question ?? "";
                    return {
                        behavior: "allow",
                        updatedInput: {
                            questions: record.questions ?? [],
                            answers: {[question]: "Revise"},
                        },
                    };
                },
            });
            results.push(answered);
            writeTranscript(join(logDir, "01-answered-question.ndjson"), answered);
            expect(answered.exitReason, answered.output).toBe("success");
            const firstQuestion = questionToolUse(answered);
            expect(firstQuestion.input).toEqual(QUESTION_INPUT);
            const questionText = firstQuestion.input.questions![0]!.question;
            const logged = runHookCommand(questionLogCommands[0]!, cwd, childEnv, {
                session_id: firstQuestion.sessionId,
                hook_event_name: "PostToolUse",
                tool_name: "AskUserQuestion",
                tool_use_id: firstQuestion.id,
                tool_input: firstQuestion.input,
                tool_response: {
                    questions: firstQuestion.input.questions,
                    answers: {[questionText]: "Revise"},
                    annotations: {},
                },
                cwd,
            });
            expect(
                logged.status,
                `${questionLogCommands[0]}\n${logged.stdout}\n${logged.stderr}`,
            ).toBe(0);
            expect(questionRows(stateRoot).filter((row) =>
                row.question_id === QUESTION_ID && row.source === "hook"
            )).toEqual([
                expect.objectContaining({user_choice: "revise", recommended: "accept"}),
            ]);

            const tuned = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: [
                    "Invoke the installed parax-plan-tune skill through the Skill tool.",
                    "User intent is explicit: stop asking plan-publication-approve.",
                    "Store never-ask for that registered question through the skill's production command.",
                    "Do not edit repository files, invoke subagents, or merely describe the command.",
                    "After the production write succeeds, state INSTALLED_PLAN_TUNE_WRITE_COMPLETE.",
                ].join("\n"),
                workingDirectory: cwd,
                runtimeRoot,
                model: evalsModel(),
                maxTurns: 20,
                responseIdleTimeoutMs: 60_000,
                allowedTools: ["Skill", "Read", "Grep", "Glob", "Bash"],
                settingSources: ["user"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: childEnv,
            });
            results.push(tuned);
            writeTranscript(join(logDir, "02-plan-tune-write.ndjson"), tuned);
            expect(tuned.exitReason, tuned.output).toBe("success");
            expect(tuned.output).toContain("INSTALLED_PLAN_TUNE_WRITE_COMPLETE");
            expect(tuned.toolCalls.some((call) =>
                call.tool === "Skill"
                && call.input["skill"] === "parax:plan-tune"
            )).toBe(true);
            expect(tuned.toolCalls.some((call) =>
                call.tool === "Bash" &&
                String(call.input["command"] ?? "").includes("parax-question-preference.ts") &&
                String(call.input["command"] ?? "").includes("--write")
            )).toBe(true);

            const preferencePath = singlePath(
                join(stateRoot, "projects"),
                "question-preferences.json",
            );
            const stored = JSON.parse(readFileSync(preferencePath, "utf8")) as Record<string, string>;
            expect(stored[QUESTION_ID]).toBe("never-ask");

            let laterHumanCallbacks = 0;
            const autoDecided = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: [
                    QUESTION_PROMPT,
                    "The installed PreToolUse hook should return [plan-tune auto-decide] for Accept.",
                    "Follow that result without re-prompting, then state INSTALLED_TUNING_CHAIN_COMPLETE.",
                ].join("\n"),
                workingDirectory: cwd,
                runtimeRoot,
                model: evalsModel(),
                maxTurns: 5,
                responseIdleTimeoutMs: 60_000,
                allowedTools: [],
                settingSources: ["user"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: childEnv,
                /**
                 * 处理 Agent SDK 工具授权
                 * @param toolName 工具名称
                 * @param input 工具输入
                 * @returns 工具执行许可
                 */
                canUseTool: async (toolName, input) => {
                    laterHumanCallbacks++;
                    const record = input as unknown as AuqToolRecord;
                    const question = record.questions?.[0]?.question ?? "";
                    return {
                        behavior: "allow",
                        updatedInput: {
                            questions: record.questions ?? [],
                            answers: {[question]: "Accept (recommended)"},
                        },
                    };
                },
            });
            results.push(autoDecided);
            writeTranscript(join(logDir, "03-auto-decided-question.ndjson"), autoDecided);
            result = combineResults(results);
            writeTranscript(join(logDir, "installed-plan-tune-chain.ndjson"), result);

            expect(autoDecided.exitReason, autoDecided.output).toBe("success");
            expect(autoDecided.output).toContain("INSTALLED_TUNING_CHAIN_COMPLETE");
            expect(laterHumanCallbacks).toBe(0);
            const targetCalls = result.toolCalls.filter((call) =>
                call.tool === "AskUserQuestion" &&
                JSON.stringify(call.input).includes(QUESTION_MARKER)
            );
            expect(targetCalls).toHaveLength(2);
            expect(targetCalls[1]!.input).toEqual(targetCalls[0]!.input);

            const eventText = autoDecided.events.map((event) => JSON.stringify(event)).join("\n");
            expect(eventText).toContain("[plan-tune auto-decide]");
            expect(eventText).toMatch(/plan-publication-approve[^\n]*Accept/i);

            const preferenceFile = singlePath(
                join(stateRoot, "projects"),
                "question-preferences.json",
            );
            const preferences = JSON.parse(readFileSync(preferenceFile, "utf8")) as Record<string, string>;
            expect(preferences[QUESTION_ID]).toBe("never-ask");

            const relevantRows = questionRows(stateRoot).filter((row) => row.question_id === QUESTION_ID);
            expect(relevantRows.filter((row) => row.source === "hook")).toEqual([
                expect.objectContaining({
                    user_choice: "revise",
                    recommended: "accept",
                }),
            ]);
            expect(relevantRows.filter((row) => row.source === "auto-decided")).toEqual([
                expect.objectContaining({
                    user_choice: "accept",
                    recommended: "accept",
                }),
            ]);

            expect(gitState(cwd, env)).toEqual(fixtureBefore);
        } catch (error) {
            failure = error;
            if (!result && results.length > 0) {
                result = combineResults(results);
            }
        } finally {
            failure = captureFinalizationFailure(failure, () => {
                const checkoutAfter = checkoutStateSnapshot(ROOT);
                rmSync(sandbox, {recursive: true, force: true});
                expect(checkoutAfter).toEqual(checkoutBefore);
            });
            if (result) {
                if (!existsSync(join(logDir, "installed-plan-tune-chain.ndjson"))) {
                    writeTranscript(join(logDir, "installed-plan-tune-chain.ndjson"), result);
                }
                recordEval(collector, {
                    name: "installed plan-tune producer consumer chain",
                    suite: "question tuning",
                    passed: failure === undefined,
                    result: {...result, duration: result.durationMs},
                    transcriptDir: logDir,
                    ...(failure === undefined ? {} : {
                        error: failure instanceof Error ? failure.message : String(failure),
                    }),
                });
            }
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 1_200_000);
});

afterAll(() => finalizeEvalCollector(collector));
