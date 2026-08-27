/**
 * @fileoverview 通过独立 Claude CLI 子进程执行 Skill 并解析 NDJSON
 */
import {appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {isAbsolute, join} from "node:path";
import {hermeticChildEnv} from "./hermetic-env.ts";
import {modelRouteMismatch, reportedAssistantModels, reportedTopLevelModel} from "./model-reporting.ts";

/**
 * NDJSON 中的一次工具调用及其结果
 */
export interface ToolCall {
    tool: string;
    input: Record<string, unknown>;
    resultStatus: "success" | "error" | "missing";
    output: string;
    toolUseId?: string;
    subagentOf?: string;
}

/**
 * 一次 Skill 子进程运行的结构化结果
 */
export interface SkillRunResult {
    toolCalls: ToolCall[];
    exitReason: string;
    duration: number;
    output: string;
    costUsd: number;
    turnsUsed: number;
    usageReported: boolean;
    transcript: Record<string, unknown>[];
    model: string;
    responseModels?: string[];
}

// 已确认的沙箱启动失败标记
const SANDBOX_STARTUP_MARKERS = ["apply-seccomp:"] as const;

/**
 * 查找 Bash 工具中的沙箱启动失败
 * @param toolCalls 工具调用列表
 * @returns 失败输出，未发现时返回 null
 */
export function sandboxStartupFailure(
    toolCalls: readonly {tool: string; output?: string}[],
): string | null {
    for (const call of toolCalls) {
        if (call.tool !== "Bash") {
            continue;
        }
        const output = call.output ?? "";
        if (SANDBOX_STARTUP_MARKERS.some((marker) => output.includes(marker))) {
            return output;
        }
    }
    return null;
}

/**
 * NDJSON 解析结果
 */
export interface ParsedNDJSON {
    transcript: Record<string, unknown>[];
    resultLine: Record<string, unknown> | null;
    toolCalls: ToolCall[];
    model: string;
    responseModels: string[];
}

/**
 * 提取工具结果中的文本内容
 * @param content 工具结果内容
 * @returns 拼接后的文本
 */
function toolResultText(content: unknown): string {
    if (typeof content === "string") {
        return content;
    }
    if (!Array.isArray(content)) {
        return "";
    }
    return content.flatMap((block) => {
        if (!block || typeof block !== "object") {
            return [];
        }
        const text = (block as Record<string, unknown>)["text"];
        return typeof text === "string" ? [text] : [];
    }).join("");
}

/**
 * 把 NDJSON 行解析成结构化转录
 * @param lines NDJSON 行
 * @returns 解析后的转录、结果和工具调用
 */
export function parseNDJSON(lines: string[]): ParsedNDJSON {
    const transcript: Record<string, unknown>[] = [];
    let resultLine: Record<string, unknown> | null = null;
    const toolCalls: ToolCall[] = [];
    const callsById = new Map<string, ToolCall>();

    for (const line of lines) {
        if (!line.trim()) {
            continue;
        }
        let event: Record<string, unknown>;
        try {
            event = JSON.parse(line) as Record<string, unknown>;
        } catch {
            continue;
        }
        transcript.push(event);

        if (event["type"] === "assistant") {
            const msg = event["message"] as {content?: unknown[]} | undefined;
            // null / 空串都当"父会话自己发的"——实测父会话那行就是 parent_tool_use_id: null。
            const parent = event["parent_tool_use_id"];
            const subagentOf = typeof parent === "string" && parent !== "" ? parent : undefined;
            for (const item of msg?.content ?? []) {
                const it = item as {
                    type?: string;
                    id?: string;
                    name?: string;
                    input?: Record<string, unknown>;
                };
                if (it.type === "tool_use") {
                    const call: ToolCall = {
                        tool: it.name ?? "unknown",
                        input: it.input ?? {},
                        resultStatus: "missing",
                        output: "",
                        ...(it.id === undefined ? {} : {toolUseId: it.id}),
                        ...(subagentOf === undefined ? {} : {subagentOf}),
                    };
                    toolCalls.push(call);
                    if (it.id) {
                        callsById.set(it.id, call);
                    }
                }
            }
        }
        if (event["type"] === "user") {
            const msg = event["message"] as {content?: unknown[]} | undefined;
            for (const item of msg?.content ?? []) {
                const it = item as {
                    type?: string;
                    tool_use_id?: string;
                    content?: unknown;
                    is_error?: boolean;
                };
                if (it.type !== "tool_result" || !it.tool_use_id) {
                    continue;
                }
                const call = callsById.get(it.tool_use_id);
                if (!call) {
                    continue;
                }
                call.resultStatus = it.is_error === true ? "error" : "success";
                call.output = toolResultText(it.content);
            }
        }
        if (event["type"] === "result") {
            resultLine = event;
        }
    }
    return {
        transcript,
        resultLine,
        toolCalls,
        model: reportedTopLevelModel(transcript),
        responseModels: reportedAssistantModels(transcript),
    };
}

/**
 * 截断过长文本
 * @param text 原始文本
 * @param max 最大长度
 * @returns 截断后的文本
 */
function truncate(text: string, max: number): string {
    return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * Skill 子进程使用的 Bash 沙箱边界
 */
export interface RunSkillSandbox {
    allowWrite: readonly string[];
    denyWrite?: readonly string[];
}

/**
 * 构建 Claude CLI 的封闭沙箱设置
 * @param sandbox 写入边界
 * @returns Claude CLI 设置对象
 */
export function buildClaudeSandboxSettings(sandbox: RunSkillSandbox): Record<string, unknown> {
    for (const path of [...sandbox.allowWrite, ...(sandbox.denyWrite ?? [])]) {
        if (!isAbsolute(path)) {
            throw new Error(`sandbox paths must be absolute: ${path}`);
        }
    }
    return {
        sandbox: {
            enabled: true,
            autoAllowBashIfSandboxed: false,
            allowUnsandboxedCommands: false,
            failIfUnavailable: true,
            filesystem: {
                allowWrite: [...sandbox.allowWrite],
                ...(sandbox.denyWrite === undefined ? {} : {denyWrite: [...sandbox.denyWrite]}),
            },
            network: {
                allowedDomains: [],
                deniedDomains: ["*"],
                strictAllowlist: true,
                allowUnixSockets: [],
                allowAllUnixSockets: false,
                allowLocalBinding: false,
            },
        },
    };
}

export type ClaudePermissionMode =
    | "plan"
    | "default"
    | "acceptEdits"
    | "bypassPermissions"
    | "auto"
    | "dontAsk";

/**
 * 构建 Claude CLI 参数
 * @param model 可选模型覆盖值
 * @param maxTurns 最大轮次
 * @param allowedTools 预批准工具
 * @param disallowedTools 禁用工具
 * @param settingsFile 可选设置文件
 * @param availableTools 可用工具闭集
 * @param permissionMode 权限模式
 * @param pluginDirs 插件目录
 * @returns Claude CLI 参数
 */
export function buildClaudeCliArgs(
    model: string | undefined,
    maxTurns: number,
    allowedTools: readonly string[],
    disallowedTools: readonly string[],
    settingsFile?: string,
    availableTools?: readonly string[],
    permissionMode?: ClaudePermissionMode,
    pluginDirs: readonly string[] = [],
): string[] {
    return [
        "-p",
        ...(model === undefined ? [] : ["--model", model]),
        "--output-format", "stream-json",
        "--verbose",
        "--max-turns", String(maxTurns),
        ...(permissionMode === undefined ? [] : ["--permission-mode", permissionMode]),
        ...(settingsFile === undefined ? [] : ["--settings", settingsFile]),
        ...(availableTools === undefined ? [] : ["--tools", availableTools.join(",")]),
        ...pluginDirs.flatMap((path) => ["--plugin-dir", path]),
        "--allowed-tools", ...allowedTools,
        // 变长参数必须在最后，后面任何标志都会被它吞成工具名。
        ...(disallowedTools.length > 0 ? ["--disallowedTools", ...disallowedTools] : []),
    ];
}

/**
 * Skill 子进程运行参数
 */
export interface RunSkillOptions {
    prompt: string;
    workingDirectory: string;
    runtimeRoot: string;
    maxTurns?: number;
    allowedTools?: string[];
    availableTools?: string[];
    disallowedTools?: string[];
    pluginDirs?: string[];
    timeout?: number;
    model?: string;
    permissionMode?: ClaudePermissionMode;
    logDir?: string;
    testName?: string;
    env?: Record<string, string>;
    sandbox?: RunSkillSandbox;
    extraAllow?: readonly string[];
    credentials?: "operator" | "none";
    stopWhen?: (visibleText: string, toolCalls: readonly ToolCall[]) => boolean;
}

/**
 * 向隔离 CLI 的进程组发送信号
 * @param pid 进程编号
 * @param signal 终止信号
 * @param killDirect 直接终止回退函数
 */
function signalProcessTree(pid: number, signal: NodeJS.Signals, killDirect: () => void): void {
    if (process.platform !== "win32") {
        try {
            process.kill(-pid, signal);
            return;
        } catch {
            // 平台不支持进程组时回退到直接终止
        }
    }
    try {
        killDirect();
    } catch {
        // 进程已经退出
    }
}

/**
 * 执行一次 Skill 子进程并保留失败证据
 * @param options Skill 运行参数
 * @returns 结构化运行结果
 */
export async function runSkill(options: RunSkillOptions): Promise<SkillRunResult> {
    const {
        prompt,
        workingDirectory,
        runtimeRoot,
        maxTurns = 25,
        allowedTools = ["Read", "Grep", "Glob", "Write"],
        availableTools,
        disallowedTools = [],
        pluginDirs = [],
        timeout = 300_000,
        model: requestedModel,
        permissionMode,
        logDir,
        testName,
        env: extraEnv,
        sandbox,
        extraAllow,
        credentials,
        stopWhen,
    } = options;

    const startTime = Date.now();

    if (logDir) {
        try {
            mkdirSync(logDir, {recursive: true});
        } catch {
            // 日志失败不能拖垮被测流程
        }
    }

    // 临时设置放在被测工作目录之外，收尾时统一删除
    const runDir = mkdtempSync(join(tmpdir(), `.parax-run-${process.pid}-`));
    const proc = (() => {
        try {
            let settingsFile: string | undefined;
            if (sandbox !== undefined) {
                settingsFile = join(runDir, "settings.json");
                writeFileSync(settingsFile, `${JSON.stringify(buildClaudeSandboxSettings(sandbox))}\n`);
            }

            // --settings 必须在 --disallowedTools 前；后者是变长参数，后面不能再跟别的标志。
            const args = buildClaudeCliArgs(
                requestedModel,
                maxTurns,
                allowedTools,
                disallowedTools,
                settingsFile,
                availableTools,
                permissionMode,
                pluginDirs,
            );

            // 直接拉起 claude 并通过 stdin 传入提示词，确保超时终止真实进程且参数不经过 shell 转义
            return Bun.spawn(
                ["claude", ...args],
                {
                    cwd: workingDirectory,
                    env: hermeticChildEnv(runtimeRoot, extraEnv, {extraAllow, credentials}),
                    stdin: new Blob([prompt]),
                    stdout: "pipe",
                    stderr: "pipe",
                    detached: process.platform !== "win32",
                },
            );
        } catch (error) {
            try {
                rmSync(runDir, {recursive: true, force: true});
            } catch {
                // 临时目录清理失败不覆盖启动错误
            }
            throw error;
        }
    })();

    let timedOut = false;
    const stderrPromise = new Response(proc.stderr).text();
    const reader = proc.stdout.getReader();
    const timeoutId = setTimeout(() => {
        timedOut = true;
        signalProcessTree(proc.pid, "SIGTERM", () => proc.kill());
        reader.cancel().catch(() => {
            // 输出流已经关闭
        });
    }, timeout);

    const collected: string[] = [];
    const liveCalls: ToolCall[] = [];
    const liveCallsById = new Map<string, ToolCall>();
    let liveTools = 0;
    let stoppedEarly = false;
    let visibleText = "";
    const decoder = new TextDecoder();
    let buf = "";

    try {
        for (;;) {
            if (stoppedEarly) {
                break;
            }
            const {done, value} = await reader.read();
            if (done) {
                break;
            }
            buf += decoder.decode(value, {stream: true});
            const lines = buf.split("\n");
            buf = lines.pop() ?? "";
            for (const line of lines) {
                if (!line.trim()) {
                    continue;
                }
                collected.push(line);
                // 实时进度打到 stderr:一次跑好几分钟,没有进度看不出是卡住还是在干活。
                try {
                    const event = JSON.parse(line) as Record<string, unknown>;
                    if (event["type"] === "assistant") {
                        const msg = event["message"] as {content?: unknown[]} | undefined;
                        const parent = event["parent_tool_use_id"];
                        const subagentOf = typeof parent === "string" && parent !== "" ? parent : undefined;
                        for (const item of msg?.content ?? []) {
                            const it = item as {
                                type?: string; id?: string; name?: string; input?: unknown; text?: string;
                            };
                            if (it.type === "text" && typeof it.text === "string") {
                                visibleText += `${it.text}\n`;
                                continue;
                            }
                            if (it.type !== "tool_use") {
                                continue;
                            }
                            liveTools++;
                            const call: ToolCall = {
                                tool: it.name ?? "unknown",
                                input: (it.input ?? {}) as Record<string, unknown>,
                                resultStatus: "missing",
                                output: "",
                                ...(it.id === undefined ? {} : {toolUseId: it.id}),
                                ...(subagentOf === undefined ? {} : {subagentOf}),
                            };
                            liveCalls.push(call);
                            if (it.id) {
                                liveCallsById.set(it.id, call);
                            }
                            const elapsed = Math.round((Date.now() - startTime) / 1000);
                            const desc = truncate(JSON.stringify(it.input ?? {}), 90);
                            process.stderr.write(
                                `  [${elapsed}s] tool #${liveTools}: ${it.name}(${desc})\n`,
                            );
                        }
                    }
                    if (event["type"] === "user") {
                        const msg = event["message"] as {content?: unknown[]} | undefined;
                        for (const item of msg?.content ?? []) {
                            const it = item as {
                                type?: string; tool_use_id?: string; content?: unknown; is_error?: boolean;
                            };
                            if (it.type !== "tool_result" || !it.tool_use_id) {
                                continue;
                            }
                            const call = liveCallsById.get(it.tool_use_id);
                            if (!call) {
                                continue;
                            }
                            call.resultStatus = it.is_error === true ? "error" : "success";
                            call.output = toolResultText(it.content);
                        }
                    }
                } catch {
                    // 坏行交给最终 NDJSON 解析器跳过
                }
                if (logDir && testName) {
                    try {
                        appendFileSync(join(logDir, `${testName}.ndjson`), `${line}\n`);
                    } catch {
                        // 日志失败不能拖垮被测流程
                    }
                }
                if (stopWhen && !timedOut && !stoppedEarly && stopWhen(visibleText, liveCalls)) {
                    stoppedEarly = true;
                    signalProcessTree(proc.pid, "SIGTERM", () => proc.kill());
                    // 当前 chunk 里其余完整行已经从 OS 收到了；继续收集/落日志，下一轮读流前再退出。
                    // 在这里 break 会丢掉同 chunk 的 result 行，费用、轮次和终止原因随之归零。
                }
            }
        }
    } catch {
        // 读流错误由下方退出状态统一分类
    }
    if (stoppedEarly) {
        try {
            await reader.cancel();
        } catch {
            // 读流已经断开
        }
    }

    if (buf.trim()) {
        collected.push(buf);
    }

    // 工具孙进程可能持续持有 stderr，因此子进程退出后最多再等待 5 秒
    const exitPromise = proc.exited.then((exitCode) => {
        if (timedOut || stoppedEarly) {
            signalProcessTree(proc.pid, "SIGKILL", () => proc.kill());
        }
        return exitCode;
    });
    const stderr = await Promise.race([
        stderrPromise,
        (async () => {
            await exitPromise;
            await new Promise((resolve) => setTimeout(resolve, 5_000));
            return "";
        })(),
    ]);
    const exitCode = await exitPromise;
    clearTimeout(timeoutId);
    try {
        rmSync(runDir, {recursive: true, force: true});
    } catch {
        // 临时目录清理失败不覆盖运行结果
    }

    const {transcript, resultLine, toolCalls, model, responseModels} = parseNDJSON(collected);

    let exitReason: string;
    if (timedOut) {
        exitReason = "timeout";
    } else if (exitCode === 0) {
        exitReason = "success";
    } else {
        exitReason = `exit_code_${exitCode}`;
    }
    // 主动早停与硬超时优先于子进程随后产生的结果行
    if (timedOut) {
        exitReason = "timeout";
    } else if (stoppedEarly) {
        exitReason = "stopped_early";
    } else if (resultLine) {
        // result 行比退出码可靠，因为 claude -p 会用 subtype=success 与 is_error=true 表示 API 连接失败
        const subtype = resultLine["subtype"] as string | undefined;
        if (subtype === "success" && resultLine["is_error"] === true) {
            exitReason = "error_api";
        } else if (subtype) {
            exitReason = subtype;
        }
    }

    const routeMismatch = modelRouteMismatch(model, responseModels);
    if (routeMismatch !== null) {
        exitReason = routeMismatch;
    }

    // 成功状态下仍要确认每条 Bash 命令真正执行
    if (sandbox !== undefined && exitReason === "success") {
        const evidence = sandboxStartupFailure(toolCalls);
        if (evidence !== null) {
            exitReason = `sandbox_unavailable(command did not run; run invalid): ${evidence.split("\n")[0] ?? ""}`;
        }
    }

    if (logDir && testName && exitReason !== "success") {
        try {
            writeFileSync(
                join(logDir, `${testName}-failure.json`),
                `${JSON.stringify({
                    exitReason,
                    duration: Date.now() - startTime,
                    toolCount: liveTools,
                    model,
                    responseModels,
                    stderr: stderr.slice(0, 2000),
                    result: resultLine ?? null,
                }, null, 2)}\n`,
            );
        } catch {
            // 失败证据落盘失败不覆盖原始退出状态
        }
    }

    return {
        toolCalls,
        exitReason,
        duration: Date.now() - startTime,
        output: (resultLine?.["result"] as string | undefined) ?? "",
        costUsd: (resultLine?.["total_cost_usd"] as number | undefined) ?? 0,
        turnsUsed: (resultLine?.["num_turns"] as number | undefined) ?? 0,
        usageReported: typeof resultLine?.["total_cost_usd"] === "number" &&
            Number.isFinite(resultLine["total_cost_usd"]) &&
            typeof resultLine["num_turns"] === "number" && Number.isFinite(resultLine["num_turns"]),
        transcript,
        model,
        responseModels,
    };
}
