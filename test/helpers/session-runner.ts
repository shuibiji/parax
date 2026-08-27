/**
 * @fileoverview 把 `claude -p` 当独立子进程拉起来跑一个 skill,收流式 NDJSON。
 *
 * 为什么是子进程而不是 SDK:这样在 Claude Code 会话内部也能跑(实测从本会话拉起
 * `claude -p` 可以正常返回)。提示词走 stdin,避开 shell 转义。
 *
 * NDJSON 解析拆成纯函数 parseNDJSON,不碰 I/O——于是可以喂合成的转录去测解析逻辑,
 * 不用花钱跑真代理。这是 gstack 的分法,照抄。
 */
import {appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {isAbsolute, join} from "node:path";
import {hermeticChildEnv} from "./hermetic-env.ts";
import {modelRouteMismatch, reportedAssistantModels, reportedTopLevelModel} from "./model-reporting.ts";

/** 一次工具调用。input 形状随工具而异,不强行收窄。 */
export interface ToolCall {
    tool: string;
    input: Record<string, unknown>;
    /** tool_result 的执行状态;没收到匹配结果就保持 missing。 */
    resultStatus: "success" | "error" | "missing";
    /** tool_result 的文本内容;没结果或没有文本块时为空。 */
    output: string;
    /** NDJSON 里的 tool_use id；子代理调用用 subagentOf 指回父 Agent/Task 的这个 id。 */
    toolUseId?: string;
    /**
     * 有值 = 这次调用是**子代理**发的,值是派它出去那次 Agent 调用的 id。
     * 父会话自己发的没有这个键(不是空串,是压根没有——`toEqual` 才不会被它带偏)。
     *
     * 来自流里的 `parent_tool_use_id`。要分是因为 `--tools` 那份可用工具清单
     * 只约束父会话:实测父会话被 `--tools Read,Bash` 挡住 Glob(它答 "NOGLOB"),
     * 子代理却照样 Glob,两边同流。不分就会拿子代理的调用去判父会话违规。
     */
    subagentOf?: string;
}

export interface SkillRunResult {
    toolCalls: ToolCall[];
    /** success | timeout | error_max_turns | error_api | exit_code_N */
    exitReason: string;
    /** 毫秒 */
    duration: number;
    /** 代理的最终文本输出 */
    output: string;
    /** 这次跑实际花了多少美元(取自 result 行的 total_cost_usd) */
    costUsd: number;
    /** 用掉几轮 */
    turnsUsed: number;
    /** costUsd 与 turnsUsed 是否来自 Claude CLI 的 result 事件。 */
    usageReported: boolean;
    /** 完整转录,给需要自己挖的断言用 */
    transcript: Record<string, unknown>[];
    /** 父级响应模型；不采用系统或请求标签。 */
    model: string;
    /** 所有助手响应报告的模型，包括子代理。 */
    responseModels?: string[];
}

/**
 * 沙箱**没起来**时,Bash 结果里会出现的字面串。
 *
 * 只登记本机 2026-08-09 实测见过的这一条。不写别的平台的猜测形状——按 CLAUDE.md 6.4,
 * 静态判据只承诺逐字匹配,编造没见过的串等于给自己发一张永远不会响的警报。
 */
const SANDBOX_STARTUP_MARKERS = ["apply-seccomp:"] as const;

/**
 * 这次跑的沙箱到底起来没有。起来了返回 null;没起来返回那条 Bash 结果的原文。
 *
 * 为什么需要它:沙箱起不来的时候 claude **不报错**——tool_result 的 is_error 是 false,
 * 命令没跑,输出只有 apply-seccomp 那行。代理会以为 shell 坏了然后放弃,测试于是红在
 * 下游一条毫不相干的断言上(实测红在"父会话没派子代理")。不认出来就会一直往
 * 散文和产物身上找原因,而那两样都是好的。
 *
 * 只看 Bash:别的工具的输出里出现这串(比如 Read 到一份讲这个故障的笔记)不算数。
 */
export function sandboxStartupFailure(
    toolCalls: readonly {tool: string; output?: string}[],
): string | null {
    for (const call of toolCalls) {
        if (call.tool !== "Bash") { continue; }
        const output = call.output ?? "";
        if (SANDBOX_STARTUP_MARKERS.some((marker) => output.includes(marker))) { return output; }
    }
    return null;
}

export interface ParsedNDJSON {
    transcript: Record<string, unknown>[];
    resultLine: Record<string, unknown> | null;
    toolCalls: ToolCall[];
    model: string;
    responseModels: string[];
}

function toolResultText(content: unknown): string {
    if (typeof content === "string") { return content; }
    if (!Array.isArray(content)) { return ""; }
    return content.flatMap((block) => {
        if (!block || typeof block !== "object") { return []; }
        const text = (block as Record<string, unknown>)["text"];
        return typeof text === "string" ? [text] : [];
    }).join("");
}

/**
 * 把 NDJSON 行解析成结构化转录。纯函数,无 I/O、无副作用——
 * 流式读取器和单元测试共用它。坏行跳过,不抛:一行坏掉不该让整次跑作废。
 */
export function parseNDJSON(lines: string[]): ParsedNDJSON {
    const transcript: Record<string, unknown>[] = [];
    let resultLine: Record<string, unknown> | null = null;
    const toolCalls: ToolCall[] = [];
    const callsById = new Map<string, ToolCall>();

    for (const line of lines) {
        if (!line.trim()) { continue; }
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
                    if (it.id) { callsById.set(it.id, call); }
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
                if (it.type !== "tool_result" || !it.tool_use_id) { continue; }
                const call = callsById.get(it.tool_use_id);
                if (!call) { continue; }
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

function truncate(s: string, max: number): string {
    return s.length > max ? `${s.slice(0, max)}…` : s;
}

export interface RunSkillSandbox {
    /** Bash 获准写入的绝对目录。未列出的目录由 Claude Code sandbox 默认拒绝。 */
    allowWrite: readonly string[];
    /** 额外拒绝的绝对路径；不要靠父目录 allow + 子路径 deny 表达安全边界。 */
    denyWrite?: readonly string[];
}

/**
 * 把调用方给的路径变成 Claude Code 2.1.224 的 fail-closed sandbox 配置。
 * 本机真 CLI A/B 已验证：主进程仍能请求模型；Bash 只能写 cwd + allowWrite，
 * 且不能访问 loopback。拆成纯函数，免费测试可以逐字段钉住这份安全合同。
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

export interface RunSkillOptions {
    prompt: string;
    /** 子进程的 cwd,通常是样例仓库目录 */
    workingDirectory: string;
    /**
     * `${PARAX_ROOT}` 代入什么。parax 的 STOP 指针是绝对路径,
     * 指错地方代理读不到分段,测试会以"没读该读的段"假红。必填。
     */
    runtimeRoot: string;
    maxTurns?: number;
    /**
     * 预批准的工具。**注意它不是排他白名单**——实测同一份 `--allowed-tools Read`
     * 之下,Write 被挡住、Bash 却照跑不误。要真的禁掉某个工具,用 disallowedTools。
     */
    allowedTools?: string[];
    /**
     * 真正的可用工具闭集，对应 Claude Code `--tools`。完整 ship 场景用它只暴露
     * Read/Bash/Agent；Write/Edit 不受 Bash OS sandbox 约束，不能只靠转录事后审计。
     * 未传时保持既有调用的默认工具集合。
     */
    availableTools?: string[];
    /**
     * 真正禁掉的工具。实测 `--disallowedTools Bash Agent` 之后代理连试都不试,
     * 直接回答做不到。凡是"这次跑不许用 X"的断言,都必须走这里,不能只靠
     * allowedTools 不列 X。
     */
    disallowedTools?: string[];
    /** 显式加载的本地 Claude 插件目录 */
    pluginDirs?: string[];
    /** 毫秒 */
    timeout?: number;
    /** 显式模型覆盖；未传时沿用当前 Claude Code 选择。 */
    model?: string;
    /**
     * Claude Code 权限模式。ship 的真实行为评测照 gstack 用 plan mode：允许只读分析，
     * 不让真代理 commit、push 或开 PR。未传时保持既有调用的默认模式。
     */
    permissionMode?: ClaudePermissionMode;
    /** 有值时把逐行 NDJSON 与进度落到这个目录,失败后能翻 */
    logDir?: string;
    /** 落盘文件名前缀 */
    testName?: string;
    /** 额外环境变量,最后展开,压得过隔离默认值 */
    env?: Record<string, string>;
    /**
     * 可选的 Bash 硬隔离。启用时 fail closed：sandbox 依赖不可用就不启动代理。
     * 只作用于显式传入的高风险场景；其余调用方保持现状。
     */
    sandbox?: RunSkillSandbox;
    /**
     * 隔离默认剥掉凭据类变量。驱动外部服务的用例用这个把自己那几个放回去
     * (如 codex 传 ["OPENAI_API_KEY", "CODEX_*"])——否则那次调用必然认证失败,
     * 而"认证失败"和"功能坏了"在结果里长得一样,测试就白跑了。
     */
    extraAllow?: readonly string[];
    /** 本地假 API 探针用 none；默认 operator 保持既有付费 Eval 的认证方式。 */
    credentials?: "operator" | "none";
    /**
     * 提前收工判据。每收到一段 assistant 文本、一次工具调用或匹配的工具结果就喂一次：
     * 第一个参数是累计可见文本，第二个是到目前为止的工具调用（结果到达后会就地更新
     * `resultStatus` / `output`）。返回 true 就终止这次跑，`exitReason` 记为
     * `stopped_early`。
     *
     * 为什么两样都要喂：2026-08-11 那次双声真跑，证据（子代理派发 + codex 调用）
     * 在第 102 秒就齐了，可判据只看得见文本、而模型始终没打出阶段标记，于是又白跑了
     * 250 秒。证据在工具调用里的场景，光看文本停不下来。
     *
     * 为什么要有：gstack 的顺序用例看到终局标记就 break、close
     * (`~/.cache/parax-gstack-ref/test/skill-e2e-autoplan-chain.test.ts:126-131, 142`)——
     * 它验的是"阶段按序跑到了"，不是"整条流程收尾了"。parax 此前只有超时一条出口，
     * autoplan 顺序用例因此必须等整条流程跑完，连续三次撞 1600 秒超时、零结论。
     *
     * 文本只取 assistant 的 text 块：工具输入里可能原样带着标记串（比如代理正在 Read
     * 那段散文），拿它当"阶段跑完了"会提前收工在错误的位置上。工具调用另给一路，
     * 判据自己决定看哪一路。
     */
    stopWhen?: (visibleText: string, toolCalls: readonly ToolCall[]) => boolean;
}

/** 向隔离的 CLI 进程组发信号；Windows 或 spawn 失败时退回直接进程。 */
function signalProcessTree(pid: number, signal: NodeJS.Signals, killDirect: () => void): void {
    if (process.platform !== "win32") {
        try {
            process.kill(-pid, signal);
            return;
        } catch { /* fall back to the direct process */ }
    }
    try { killDirect(); } catch { /* process already exited */ }
}

/**
 * 跑一次。返回结构化结果;超时/非零退出不抛异常——由调用方断言 exitReason,
 * 这样失败时能拿到已经收到的转录,而不是只有一个异常。
 */
export async function runSkill(opts: RunSkillOptions): Promise<SkillRunResult> {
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
    } = opts;

    const startTime = Date.now();

    if (logDir) {
        try { mkdirSync(logDir, {recursive: true}); } catch { /* 落日志失败不该让测试挂 */ }
    }

    // 刻意**不**传 --dangerously-skip-permissions。实测对照:
    //   Read 白名单 + skip-permissions → 代理照样用了 Write,文件真被写出来
    //   Read 白名单,不加 skip-permissions → Write 被拒,文件没写出,运行正常收尾
    // skip-permissions 会把工具限制整个架空;-p 模式下没人批准时是**拒绝**而不是挂起,
    // 所以去掉它既拿回限制又不会卡死。上游 gstack 的运行器两个都传,
    // 它那边的工具白名单因此也是不生效的——机制照抄,但坏掉的保证不抄。
    //
    // 可选 settings 写到 workingDirectory **之外**：并发清理不会在 claude
    // 读取之前删掉它。runDir 在进程收尾后整棵删除，不往项目里落临时文件。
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

            // 直接拉起 claude，提示词走 stdin。没有 shell 包装层，所以超时杀掉的就是
            // 真正的 claude 进程；参数也不经过 shell 拼接或转义。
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
            try { rmSync(runDir, {recursive: true, force: true}); } catch { /* 非致命 */ }
            throw error;
        }
    })();

    let timedOut = false;
    const stderrPromise = new Response(proc.stderr).text();
    const reader = proc.stdout.getReader();
    const timeoutId = setTimeout(() => {
        timedOut = true;
        signalProcessTree(proc.pid, "SIGTERM", () => proc.kill());
        reader.cancel().catch(() => { /* stream already closed */ });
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
            if (stoppedEarly) { break; }
            const {done, value} = await reader.read();
            if (done) { break; }
            buf += decoder.decode(value, {stream: true});
            const lines = buf.split("\n");
            buf = lines.pop() ?? "";
            for (const line of lines) {
                if (!line.trim()) { continue; }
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
                            if (it.type !== "tool_use") { continue; }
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
                            if (it.id) { liveCallsById.set(it.id, call); }
                            const elapsed = Math.round((Date.now() - startTime) / 1000);
                            const desc = truncate(JSON.stringify(it.input ?? {}), 90);
                            process.stderr.write(`  [${elapsed}s] 工具 #${liveTools}: ${it.name}(${desc})\n`);
                        }
                    }
                    if (event["type"] === "user") {
                        const msg = event["message"] as {content?: unknown[]} | undefined;
                        for (const item of msg?.content ?? []) {
                            const it = item as {
                                type?: string; tool_use_id?: string; content?: unknown; is_error?: boolean;
                            };
                            if (it.type !== "tool_result" || !it.tool_use_id) { continue; }
                            const call = liveCallsById.get(it.tool_use_id);
                            if (!call) { continue; }
                            call.resultStatus = it.is_error === true ? "error" : "success";
                            call.output = toolResultText(it.content);
                        }
                    }
                } catch { /* 坏行留给 parseNDJSON */ }
                if (logDir && testName) {
                    try { appendFileSync(join(logDir, `${testName}.ndjson`), `${line}\n`); } catch { /* 非致命 */ }
                }
                if (stopWhen && !timedOut && !stoppedEarly && stopWhen(visibleText, liveCalls)) {
                    stoppedEarly = true;
                    signalProcessTree(proc.pid, "SIGTERM", () => proc.kill());
                    // 当前 chunk 里其余完整行已经从 OS 收到了；继续收集/落日志，下一轮读流前再退出。
                    // 在这里 break 会丢掉同 chunk 的 result 行，费用、轮次和终止原因随之归零。
                }
            }
        }
    } catch { /* 读流出错:走下面的退出码分支 */ }
    // 提前收工时必须主动断开读端:不断开的话下面 `await proc.exited` 之前仍挂着一个
    // 未消费的流,收工就变成了"等它自己结束"。
    if (stoppedEarly) { try { await reader.cancel(); } catch { /* 已经断了 */ } }

    if (buf.trim()) { collected.push(buf); }

    // 持有 stderr 的工具孙进程也可能让完整 drain 永远不结束。正常路径仍取完整 stderr；
    // 子进程退出后管道还不关，则最多再等 5 秒。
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
    try { rmSync(runDir, {recursive: true, force: true}); } catch { /* 非致命 */ }

    const {transcript, resultLine, toolCalls, model, responseModels} = parseNDJSON(collected);

    let exitReason: string;
    if (timedOut) {
        exitReason = "timeout";
    } else if (exitCode === 0) {
        exitReason = "success";
    } else {
        exitReason = `exit_code_${exitCode}`;
    }
    // 主动早停与硬超时都压过 result 行：两者会终止子进程，而 claude 收到信号后
    // 可能再吐 `error_during_execution`。拿那行覆盖 timeout，会把 720 秒硬上限伪装成
    // 普通执行失败（2026-08-11 的 implement 真跑已复现）。
    if (timedOut) {
        exitReason = "timeout";
    } else if (stoppedEarly) {
        exitReason = "stopped_early";
    } else if (resultLine) {
        // result 行比正常退出码准:claude -p 会用 subtype=success + is_error=true 表示
        // API 连接失败,只看退出码会把它当成功。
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

    // 要了沙箱、claude 也说这次跑成功了,但每条 Bash 其实都没跑起来——那就不是成功。
    // 这里把归因摆到失败信息的第一行,省得下游断言把人引到散文和产物上去找原因。
    if (sandbox !== undefined && exitReason === "success") {
        const evidence = sandboxStartupFailure(toolCalls);
        if (evidence !== null) {
            exitReason = `sandbox_unavailable(命令根本没跑,这次跑作废): ${evidence.split("\n")[0] ?? ""}`;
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
        } catch { /* 非致命 */ }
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
