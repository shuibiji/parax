/**
 * @fileoverview 把 `claude -p` 当独立子进程拉起来跑一个 skill,收流式 NDJSON。
 *
 * 为什么是子进程而不是 SDK:这样在 Claude Code 会话内部也能跑(实测从本会话拉起
 * `claude -p` 可以正常返回)。提示词走 stdin,避开 shell 转义。
 *
 * NDJSON 解析拆成纯函数 parseNDJSON,不碰 I/O——于是可以喂合成的转录去测解析逻辑,
 * 不用花钱跑真代理。这是 gstack 的分法,照抄。
 */
import {appendFileSync, mkdirSync, unlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {hermeticChildEnv} from "./hermetic-env.ts";

/** 一次工具调用。input 形状随工具而异,不强行收窄。 */
export interface ToolCall {
    tool: string;
    input: Record<string, unknown>;
    /** tool_result 的执行状态;没收到匹配结果就保持 missing。 */
    resultStatus: "success" | "error" | "missing";
    /** tool_result 的文本内容;没结果或没有文本块时为空。 */
    output: string;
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
    /** 完整转录,给需要自己挖的断言用 */
    transcript: Record<string, unknown>[];
    /** 用的哪个模型。必填不给默认——不知道哪个模型跑的,结果没法归因 */
    model: string;
}

export interface ParsedNDJSON {
    transcript: Record<string, unknown>[];
    resultLine: Record<string, unknown> | null;
    toolCalls: ToolCall[];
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
    return {transcript, resultLine, toolCalls};
}

function truncate(s: string, max: number): string {
    return s.length > max ? `${s.slice(0, max)}…` : s;
}

export interface RunSkillOptions {
    prompt: string;
    /** 子进程的 cwd,通常是样例仓库目录 */
    workingDirectory: string;
    /**
     * `${CLAUDE_PLUGIN_ROOT}` 代入什么。parax 的 STOP 指针是绝对路径,
     * 指错地方代理读不到分段,测试会以"没读该读的段"假红。必填。
     */
    pluginRoot: string;
    maxTurns?: number;
    /**
     * 预批准的工具。**注意它不是排他白名单**——实测同一份 `--allowed-tools Read`
     * 之下,Write 被挡住、Bash 却照跑不误。要真的禁掉某个工具,用 disallowedTools。
     */
    allowedTools?: string[];
    /**
     * 真正禁掉的工具。实测 `--disallowedTools Bash Agent` 之后代理连试都不试,
     * 直接回答做不到。凡是"这次跑不许用 X"的断言,都必须走这里,不能只靠
     * allowedTools 不列 X。
     */
    disallowedTools?: string[];
    /** 毫秒 */
    timeout?: number;
    /** 用哪个模型。必填——不知道哪个模型跑的,结果没法归因 */
    model: string;
    /** 有值时把逐行 NDJSON 与进度落到这个目录,失败后能翻 */
    logDir?: string;
    /** 落盘文件名前缀 */
    testName?: string;
    /** 额外环境变量,最后展开,压得过隔离默认值 */
    env?: Record<string, string>;
    /**
     * 隔离默认剥掉凭据类变量。驱动外部服务的用例用这个把自己那几个放回去
     * (如 codex 传 ["OPENAI_API_KEY", "CODEX_*"])——否则那次调用必然认证失败,
     * 而"认证失败"和"功能坏了"在结果里长得一样,测试就白跑了。
     */
    extraAllow?: readonly string[];
}

/**
 * 跑一次。返回结构化结果;超时/非零退出不抛异常——由调用方断言 exitReason,
 * 这样失败时能拿到已经收到的转录,而不是只有一个异常。
 */
export async function runSkill(opts: RunSkillOptions): Promise<SkillRunResult> {
    const {
        prompt,
        workingDirectory,
        pluginRoot,
        maxTurns = 25,
        allowedTools = ["Read", "Grep", "Glob", "Write"],
        disallowedTools = [],
        timeout = 300_000,
        model,
        logDir,
        testName,
        env: extraEnv,
        extraAllow,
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
    // --disallowedTools 放在最后:它是变长参数,后面不能再跟别的标志。
    const args = [
        "-p",
        "--model", model,
        "--output-format", "stream-json",
        "--verbose",
        "--max-turns", String(maxTurns),
        "--allowed-tools", ...allowedTools,
        ...(disallowedTools.length > 0 ? ["--disallowedTools", ...disallowedTools] : []),
    ];

    // 提示词写到 workingDirectory **之外**:并发清理会在 cat 读到之前把工作目录删掉。
    const promptFile = join(
        tmpdir(),
        `.parax-prompt-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    writeFileSync(promptFile, prompt);

    const proc = Bun.spawn(
        ["sh", "-c", `cat "${promptFile}" | claude ${args.map((a) => `"${a}"`).join(" ")}`],
        {
            cwd: workingDirectory,
            env: hermeticChildEnv(pluginRoot, extraEnv, {extraAllow}),
            stdout: "pipe",
            stderr: "pipe",
        },
    );

    let timedOut = false;
    const timeoutId = setTimeout(() => {
        timedOut = true;
        proc.kill();
    }, timeout);

    const collected: string[] = [];
    let liveTools = 0;
    const stderrPromise = new Response(proc.stderr).text();
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let buf = "";

    try {
        for (;;) {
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
                        for (const item of msg?.content ?? []) {
                            const it = item as {type?: string; name?: string; input?: unknown};
                            if (it.type !== "tool_use") { continue; }
                            liveTools++;
                            const elapsed = Math.round((Date.now() - startTime) / 1000);
                            const desc = truncate(JSON.stringify(it.input ?? {}), 90);
                            process.stderr.write(`  [${elapsed}s] 工具 #${liveTools}: ${it.name}(${desc})\n`);
                        }
                    }
                } catch { /* 坏行留给 parseNDJSON */ }
                if (logDir && testName) {
                    try { appendFileSync(join(logDir, `${testName}.ndjson`), `${line}\n`); } catch { /* 非致命 */ }
                }
            }
        }
    } catch { /* 读流出错:走下面的退出码分支 */ }

    if (buf.trim()) { collected.push(buf); }

    const stderr = await stderrPromise;
    const exitCode = await proc.exited;
    clearTimeout(timeoutId);
    try { unlinkSync(promptFile); } catch { /* 非致命 */ }

    const {transcript, resultLine, toolCalls} = parseNDJSON(collected);

    let exitReason: string;
    if (timedOut) {
        exitReason = "timeout";
    } else if (exitCode === 0) {
        exitReason = "success";
    } else {
        exitReason = `exit_code_${exitCode}`;
    }
    // result 行比退出码准:claude -p 会用 subtype=success + is_error=true 表示
    // API 连接失败,只看退出码会把它当成功。
    if (resultLine) {
        const subtype = resultLine["subtype"] as string | undefined;
        if (subtype === "success" && resultLine["is_error"] === true) {
            exitReason = "error_api";
        } else if (subtype) {
            exitReason = subtype;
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
        transcript,
        model,
    };
}
