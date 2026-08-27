/**
 * @fileoverview 验证 Codegraph 成功探测会驱动真实图读取
 *
 * Tier: periodic. Cost: paid. Method: build a real Codegraph index for an isolated Git
 * fixture, run the production probe, register that fixture's stdio MCP server directly with
 * the Agent SDK, and require graph-only evidence to determine the final concrete result.
 */
import {createHash, randomUUID} from "node:crypto";
import {
    existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync,
    symlinkSync, writeFileSync,
} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {dirname, join, relative} from "node:path";
import {afterAll, describe, expect, test} from "bun:test";

import {
    type AgentSdkResult, resolveClaudeBinary, runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval,
} from "./helpers/e2e-fixture.ts";
import {PACK_INSTALL_TIMEOUT_MS} from "./helpers/fixture-dirs.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";

const ROOT = join(import.meta.dir, "..");
const CODEGRAPH_TOOL = "mcp__codegraph__codegraph_explore";
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

type RunResult = {status: number; stdout: string; stderr: string};
type ToolUse = {id: string; name: string; input: Record<string, unknown>};
type PathFingerprint =
    | {kind: "missing"}
    | {kind: "file"; size: number; mtimeMs: number; sha256?: string}
    | {kind: "link"; target: string; mtimeMs: number}
    | {kind: "other"; mtimeMs: number};

/**
 * 运行隔离测试命令
 * @param command 命令参数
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
    const child = Bun.spawnSync(command, {
        cwd,
        env: {...process.env, ...env},
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout,
    });
    return {
        status: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

/**
 * 运行必须成功的隔离命令
 * @param command 命令参数
 * @param cwd 工作目录
 * @param env 环境变量
 * @param timeout 超时时间
 * @returns 成功的命令结果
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
 * 读取隔离仓库的 Git 状态
 * @param root 仓库根目录
 * @param env 环境变量
 * @returns 提交、分支、引用和工作树状态
 */
function gitState(root: string, env: Record<string, string> = {}): {
    head: string;
    branch: string;
    refs: string;
    status: string;
} {
    /**
     * 运行一条 Git 命令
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
 * 记录路径的类型和内容指纹
 * @param path 目标路径
 * @param hashContent 是否计算文件内容摘要
 * @returns 路径指纹
 */
function fingerprint(path: string, hashContent = true): PathFingerprint {
    if (!existsSync(path)) {
        return {kind: "missing"};
    }
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
        return {kind: "link", target: readlinkSync(path), mtimeMs: stat.mtimeMs};
    }
    if (!stat.isFile()) {
        return {kind: "other", mtimeMs: stat.mtimeMs};
    }
    return {
        kind: "file",
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        ...(hashContent ? {
            sha256: createHash("sha256").update(readFileSync(path)).digest("hex"),
        } : {}),
    };
}

/**
 * 记录真实用户配置的路径指纹
 * @param realHome 真实用户主目录
 * @returns 配置路径及其指纹
 */
function operatorConfigSnapshot(realHome: string): Record<string, PathFingerprint> {
    const ordinary = [
        join(realHome, ".claude.json"),
        join(realHome, ".claude", "settings.json"),
        join(realHome, ".claude", "settings.local.json"),
        join(realHome, ".config", "claude", "claude_desktop_config.json"),
        join(realHome, ".codegraph", "config.json"),
        join(realHome, ".codegraph", "telemetry-queue.jsonl"),
    ];
    const snapshot = Object.fromEntries(ordinary.map((path) => [path, fingerprint(path)]));
    const credential = join(realHome, ".claude", ".credentials.json");
    snapshot[credential] = fingerprint(credential, false);
    return snapshot;
}

/**
 * 提取指定名称的工具调用
 * @param result Agent SDK 结果
 * @param name 工具名称
 * @returns 工具调用记录
 */
function toolUses(result: AgentSdkResult, name: string): ToolUse[] {
    return result.events.flatMap((event) => {
        if (event.type !== "assistant") {
            return [];
        }
        const content = (event as {message?: {content?: unknown[]}}).message?.content;
        if (!Array.isArray(content)) {
            return [];
        }
        return content.flatMap((block) => {
            const value = block as {
                type?: string;
                id?: string;
                name?: string;
                input?: Record<string, unknown>;
            };
            return value.type === "tool_use" && value.name === name
                ? [{id: value.id ?? "", name, input: value.input ?? {}}]
                : [];
        });
    });
}

/**
 * 查找指定工具调用对应的结果
 * @param result Agent SDK 结果
 * @param toolUseId 工具调用编号
 * @returns 工具结果正文和错误状态
 */
function linkedToolResult(result: AgentSdkResult, toolUseId: string): {content: string; isError: boolean} {
    const matches = result.events.flatMap((event) => {
        if (event.type !== "user") {
            return [];
        }
        const content = (event as {message?: {content?: unknown[]}}).message?.content;
        if (!Array.isArray(content)) {
            return [];
        }
        return content.flatMap((block) => {
            const value = block as {
                type?: string;
                tool_use_id?: string;
                content?: unknown;
                is_error?: boolean;
            };
            if (value.type !== "tool_result" || value.tool_use_id !== toolUseId) {
                return [];
            }
            const rendered = typeof value.content === "string"
                ? value.content
                : JSON.stringify(value.content);
            return [{content: rendered, isError: value.is_error === true}];
        });
    });
    expect(matches, `expected one tool result for ${toolUseId}`).toHaveLength(1);
    return matches[0]!;
}

/**
 * 拼接最后一轮助手文本
 * @param result Agent SDK 结果
 * @returns 助手最终正文
 */
function finalAssistantText(result: AgentSdkResult): string {
    const lastTurn = result.assistantTurns.at(-1);
    const content = lastTurn?.message?.content;
    if (!Array.isArray(content)) {
        return "";
    }
    return (content as Array<{type?: string; text?: string}>)
        .flatMap((block) => block.type === "text" && block.text ? [block.text] : [])
        .join("\n");
}

/**
 * 写入 Agent SDK 原始转录
 * @param path 转录文件路径
 * @param result Agent SDK 结果
 */
function writeTranscript(path: string, result: AgentSdkResult): void {
    writeFileSync(
        path,
        result.events.map((event) => JSON.stringify(event)).join("\n") + "\n",
        "utf8",
    );
}

periodic("successful Codegraph probe changes a real agent result", () => {
    test("probe exit 0 leads to a real graph read and an evidence-derived answer", async () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-e2e-codegraph-success-"));
        const logDir = `${sandbox}-logs`;
        const fixture = join(sandbox, "project");
        const sourceDir = join(fixture, "src");
        const home = join(sandbox, "home");
        const configDir = join(home, ".claude");
        const stateRoot = join(sandbox, "state");
        for (const path of [logDir, sourceDir, home, configDir, stateRoot]) {
            mkdirSync(path, {recursive: true});
        }

        const evidence = `graph-evidence-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
        const decisionSource = [
            `export const GRAPH_ONLY_DECISION = ${JSON.stringify(evidence)};`,
            "export function resolveGraphDecision(): string {",
            "    return GRAPH_ONLY_DECISION;",
            "}",
            "",
        ].join("\n");
        const reportSource = [
            'import {resolveGraphDecision} from "./decision";',
            "export function renderReport(): string {",
            "    return `decision=${resolveGraphDecision()}`;",
            "}",
            "",
        ].join("\n");
        writeFileSync(join(sourceDir, "decision.ts"), decisionSource, "utf8");
        writeFileSync(join(sourceDir, "report.ts"), reportSource, "utf8");
        writeFileSync(
            join(fixture, "package.json"),
            JSON.stringify({name: "codegraph-e2e-fixture", type: "module"}) + "\n",
            "utf8",
        );

        const env = {
            HOME: home,
            CLAUDE_CONFIG_DIR: configDir,
            PARAX_STATE_ROOT: stateRoot,
            XDG_CACHE_HOME: join(sandbox, "xdg-cache"),
            XDG_CONFIG_HOME: join(sandbox, "xdg-config"),
            CODEGRAPH_TELEMETRY: "0",
        };
        const realHome = homedir();
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        const operatorBefore = operatorConfigSnapshot(realHome);
        let fixtureBefore: ReturnType<typeof gitState> | null = null;
        let result: AgentSdkResult | null = null;
        let failure: unknown;

        try {
            for (const isolatedPath of [home, configDir, stateRoot, env.XDG_CACHE_HOME, env.XDG_CONFIG_HOME]) {
                expect(relative(realHome, isolatedPath).startsWith(".."), isolatedPath).toBe(true);
            }

            mustRun(["git", "init", "-q", "-b", "main"], fixture, env);
            mustRun(["git", "config", "user.email", "e2e@parax.test"], fixture, env);
            mustRun(["git", "config", "user.name", "parax e2e"], fixture, env);
            mustRun(["git", "add", "src", "package.json"], fixture, env);
            mustRun(["git", "commit", "-q", "-m", "fixture"], fixture, env);

            const codegraphBinary = Bun.which("codegraph");
            expect(codegraphBinary, "codegraph executable is required for this periodic test").not.toBeNull();
            mustRun([codegraphBinary!, "init", fixture], fixture, env, 300_000);
            expect(existsSync(join(fixture, ".codegraph", "codegraph.db"))).toBe(true);

            const probeScript = join(ROOT, "bin", "parax-codegraph.ts");
            const preflight = mustRun([process.execPath, probeScript, fixture], fixture, env);
            expect(JSON.parse(preflight.stdout)).toEqual(expect.objectContaining({
                available: true,
                dbExists: true,
                stale: false,
                exitCode: 0,
            }));

            fixtureBefore = gitState(fixture, env);
            const sourceBefore = {
                decision: readFileSync(join(sourceDir, "decision.ts"), "utf8"),
                report: readFileSync(join(sourceDir, "report.ts"), "utf8"),
            };

            const operatorCredential = join(realHome, ".claude", ".credentials.json");
            const isolatedCredential = join(configDir, ".credentials.json");
            if (existsSync(operatorCredential) && !existsSync(isolatedCredential)) {
                mkdirSync(dirname(isolatedCredential), {recursive: true});
                symlinkSync(operatorCredential, isolatedCredential);
            }

            const probeCommand = `bun ${JSON.stringify(probeScript)} ${JSON.stringify(fixture)}`;
            const binary = resolveClaudeBinary();
            result = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: [
                    "Automated read-only Codegraph integration test.",
                    `First run this exact production probe command with Bash: ${probeCommand}`,
                    "Continue only if its JSON reports available=true, stale=false, and exitCode=0.",
                    `Then call ${CODEGRAPH_TOOL}. Do not use Bash for source inspection.`,
                    "Ask the graph to trace renderReport through resolveGraphDecision to",
                    "GRAPH_ONLY_DECISION and obtain the exact string literal returned by that path.",
                    "The value is deliberately absent from this prompt. Do not guess it.",
                    "Return exactly CODEGRAPH_RESULT=<string literal value> after graph evidence arrives.",
                    "Do not edit files, change Git state, invoke subagents, or call any other tool.",
                ].join("\n"),
                workingDirectory: fixture,
                runtimeRoot: ROOT,
                model: evalsModel(),
                maxTurns: 8,
                allowedTools: ["Bash", CODEGRAPH_TOOL],
                settingSources: [],
                mcpServers: {
                    codegraph: {
                        type: "stdio",
                        command: codegraphBinary!,
                        args: ["serve", "--mcp", "--path", fixture, "--no-watch"],
                        env: {
                            HOME: home,
                            XDG_CACHE_HOME: env.XDG_CACHE_HOME,
                            XDG_CONFIG_HOME: env.XDG_CONFIG_HOME,
                            CODEGRAPH_TELEMETRY: "0",
                        },
                        alwaysLoad: true,
                    },
                },
                strictMcpConfig: true,
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {...env, PARAX_ROOT: ROOT},
            });
            writeTranscript(join(logDir, "codegraph-success.ndjson"), result);

            expect(result.exitReason, result.output).toBe("success");
            const bashUses = toolUses(result, "Bash");
            expect(bashUses).toHaveLength(1);
            expect(bashUses[0]!.input["command"]).toBe(probeCommand);
            const probeResult = linkedToolResult(result, bashUses[0]!.id);
            expect(probeResult.isError).toBe(false);
            expect(JSON.parse(probeResult.content)).toEqual(expect.objectContaining({
                available: true,
                dbExists: true,
                stale: false,
                exitCode: 0,
            }));

            const graphUses = toolUses(result, CODEGRAPH_TOOL);
            expect(graphUses).toHaveLength(1);
            const graphResult = linkedToolResult(result, graphUses[0]!.id);
            expect(graphResult.isError).toBe(false);
            expect(graphResult.content).toContain(evidence);
            expect(finalAssistantText(result).trim()).toBe(`CODEGRAPH_RESULT=${evidence}`);
            expect(result.toolCalls.map((call) => call.tool).sort()).toEqual([
                "Bash", CODEGRAPH_TOOL,
            ].sort());

            expect(readFileSync(join(sourceDir, "decision.ts"), "utf8")).toBe(sourceBefore.decision);
            expect(readFileSync(join(sourceDir, "report.ts"), "utf8")).toBe(sourceBefore.report);
            expect(gitState(fixture, env)).toEqual(fixtureBefore);
        } catch (error) {
            failure = error;
        } finally {
            failure = captureFinalizationFailure(failure, () => {
                const checkoutAfter = checkoutStateSnapshot(ROOT);
                const operatorAfter = operatorConfigSnapshot(realHome);
                rmSync(sandbox, {recursive: true, force: true});
                expect(checkoutAfter).toEqual(checkoutBefore);
                expect(operatorAfter).toEqual(operatorBefore);
            });
            if (result) {
                recordEval(collector, {
                    name: "codegraph success reaches graph-derived result",
                    suite: "support workflows",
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
    }, 600_000);
});

afterAll(() => finalizeEvalCollector(collector));
