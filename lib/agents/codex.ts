/**
 * @fileoverview 探测 Codex、执行原生命令并解析事件流和图片标记
 */
import {readFileSync, realpathSync, statSync} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, isAbsolute, join, resolve, sep} from "node:path";
import {writeFileAtomic} from "../file-write.ts";
import {readImageMetadata} from "../image-metadata.ts";
import {paraxStateRoot} from "../config/settings.ts";
import {codexHomeDir} from "../platform/skill-routing-files.ts";
import {
    AGENT_CHECK_EXIT, AGENT_RUN_STATUS, type AgentCheck, type AgentDriver, type AgentRequest, type AgentTokens,
    agentResult, authFailureReason, capText, parseUsage, runtimeBinEnv, spawnWithTimeout,
} from "./driver.ts";

// 外审和图片生成共用的默认超时
export const DEFAULT_CODEX_TIMEOUT_MS = 300_000;

/**
 * 解析外审和图片生成的超时毫秒数
 * @param value 环境变量值或默认毫秒数
 */
export function parseCodexTimeoutMs(value: string | number): number {
    const timeoutMs = Number(value);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        throw new Error("CODEX_TIMEOUT_MS must be a positive finite number");
    }
    return timeoutMs;
}

/**
 * 构建只带首选密钥的 Codex 子进程环境
 */
export function codexChildEnv() {
    const env = runtimeBinEnv();
    const key = env.CODEX_API_KEY?.trim() || env.OPENAI_API_KEY?.trim();
    delete env.OPENAI_API_KEY;
    if (key) {
        env.CODEX_API_KEY = key;
    } else {
        delete env.CODEX_API_KEY;
    }
    return env;
}

/**
 * 探测本机命令、密钥或登录文件和已知异常版本
 */
function probe(): AgentCheck {
    const env = codexChildEnv();
    if (!Bun.which("codex", {PATH: env.PATH})) {
        return {available: false, exitCode: AGENT_CHECK_EXIT.NOT_INSTALLED, reason: "codex CLI not found on PATH"};
    }
    if (!env.CODEX_API_KEY) {
        const home = codexHomeDir(homedir(), env);
        try {
            if (!statSync(join(home, "auth.json"), {throwIfNoEntry: false})?.isFile()) {
                return {
                    available: false, exitCode: AGENT_CHECK_EXIT.AUTH_FAILED,
                    reason: "Run codex login or set OPENAI_API_KEY / CODEX_API_KEY",
                };
            }
        } catch (error) {
            return {available: false, exitCode: AGENT_CHECK_EXIT.PROBE_ERROR, reason: (error as Error).message};
        }
    }
    const {stdout} = spawnWithTimeout(["codex", "--version"], {repoRoot: process.cwd(), prompt: "", timeoutMs: 30_000}, env);
    const version = stdout.match(/\d+\.\d+\.\d+/)?.[0];
    const check: AgentCheck = {available: true, exitCode: AGENT_CHECK_EXIT.AVAILABLE, version};
    if (!check.version) {
        check.reason = "could not determine version";
    } else if (["0.120.0", "0.120.1", "0.120.2"].includes(check.version)) {
        check.reason = `WARN: known-bad version ${check.version} (stdin deadlock); upgrade the Codex CLI`;
    }
    return check;
}

/**
 * 读取模型缓存所需的文件修改时间
 * @param file 文件路径
 */
function modelFileTime(file: string): number {
    try {
        return Math.floor(statSync(file).mtimeMs / 1000);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return 0;
        }
        throw error;
    }
}

// 区分模型本身不可用和服务商、元数据或配置错误
const MODEL_UNAVAILABLE = new RegExp(
    /\bmodel(?:\s+(?:["'`][^"'`\r\n]+["'`]|(?!(?:metadata|provider|configuration)\b)[\w./:-]+))?/.source
    + /\s+(?:(?:is|was)\s+)?(?:not supported|not found|does not exist|access denied)\b/.source,
    "i",
);

// 权限错误需明确指向具体模型
const MODEL_ACCESS_DENIED = new RegExp(
    /\b(?:no access to|do not have access to|not permitted to use|permission denied for)\s+(?:the\s+)?/.source
    + /model\s+(?:["'`][^"'`\r\n]+["'`]|[\w./:-]+)/.source,
    "i",
);

/**
 * 判断错误是否明确指出模型不可用或无权访问
 * @param text Codex 返回的错误文本
 */
function modelRejected(text: string): boolean {
    return /\bunsupported model\b(?!\s+(?:provider|metadata|configuration)\b)|\bmodel_not_found\b/i.test(text)
        || MODEL_UNAVAILABLE.test(text) || MODEL_ACCESS_DENIED.test(text);
}

/**
 * 对显式入口的模型做限时请求并维护默认模型缓存
 * @param model 本次明确指定的模型
 */
function probeModel(model?: string): AgentCheck {
    const env = codexChildEnv();
    const codexHome = codexHomeDir(homedir(), process.env);
    const cache = join(paraxStateRoot(), ".codex-model-probe");
    const now = Math.floor(Date.now() / 1000);
    let times: string | undefined;
    let warning = "";
    if (!model && !env.CODEX_API_KEY) {
        try {
            times = `${modelFileTime(join(codexHome, "config.toml"))}-${modelFileTime(join(codexHome, "auth.json"))}`;
            const match = /^(MODEL_OK|MODEL_UNUSABLE) (\d+) (\d+-\d+)\n$/.exec(readFileSync(cache, "utf8"));
            if (match) {
                const age = now - Number(match[2]);
                const ttl = match[1] === "MODEL_OK" ? 3600 : 900;
                if (age >= 0 && age < ttl && match[3] === times) {
                    const model_status = match[1] as "MODEL_OK" | "MODEL_UNUSABLE";
                    return {available: model_status === "MODEL_OK", exitCode: model_status === "MODEL_OK" ? 0 : 1,
                        model_status, reason: `${model_status} (cached, not tested in this invocation)`};
                }
            }
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                warning = `; model cache unavailable: ${(error as Error).message}`;
            }
        }
    }
    const result = spawnWithTimeout([
        "codex", "exec", "-", "--skip-git-repo-check", "-s", "read-only",
        "-c", 'web_search="cached"', ...(model ? ["--model", model] : []),
    ], {repoRoot: process.cwd(), prompt: "Reply OK", timeoutMs: 30_000}, env);
    const output = `${result.stdout}\n${result.stderr}`.trim();
    let modelStatus: AgentCheck["model_status"];
    if (result.exitCode === 0) {
        modelStatus = "MODEL_OK";
    } else if (modelRejected(output) && !result.signal) {
        modelStatus = "MODEL_UNUSABLE";
    } else {
        modelStatus = "MODEL_PROBE_INCONCLUSIVE";
    }
    if (times && modelStatus !== "MODEL_PROBE_INCONCLUSIVE" && process.env.PARAX_CODEX_NO_PROBE_CACHE !== "1") {
        try {
            writeFileAtomic(cache, `${modelStatus} ${now} ${times}\n`);
        } catch (error) {
            warning += `; model cache not saved: ${(error as Error).message}`;
        }
    }
    let reason: string = modelStatus;
    if (result.exitCode !== 0) {
        const cause = result.timedOut ? "timeout after 30000ms" : result.signal || `exit ${result.exitCode}`;
        reason += ` (${cause}): ${capText(output, 500)}`;
    }
    return {
        available: modelStatus !== "MODEL_UNUSABLE", exitCode: modelStatus === "MODEL_UNUSABLE" ? 1 : 0,
        model_status: modelStatus, reason: reason + warning,
    };
}

/**
 * 解析 Codex 的逐行事件输出和错误输出
 * @param stdout 标准输出内容
 * @param stderrContent 错误输出内容
 * @param exitCode 实际退出码
 * @returns 标准化的输出分析
 */
function analyzeCodexStreams(stdout: string, stderrContent: string, exitCode: number) {
    const lines = stdout.split("\n").filter((line) => line.trim() !== "");
    let completed = false;
    let terminal_failed = false;
    let errorIndex: number | undefined;
    let malformed_lines = 0;
    const contents: string[] = [];
    const traceParts: string[] = [];
    let tokens: AgentTokens | null = null;
    let session_id: string | null = null;
    const errors: string[] = [];

    for (const line of lines) {
        let event: Record<string, unknown>;
        try {
            event = JSON.parse(line);
        } catch {
            malformed_lines++;
            continue;
        }
        if (!event || typeof event !== "object" || Array.isArray(event)) {
            malformed_lines++;
            continue;
        }
        if (event["type"] === "thread.started") {
            const threadId = event["thread_id"];
            if (typeof threadId === "string" && threadId.length > 0) {
                session_id = threadId;
            }
            continue;
        }
        if (event["type"] === "turn.completed") {
            completed = true;
            if (exitCode === 0 && !terminal_failed && errorIndex !== undefined && contents.slice(errorIndex).some((text) => text.trim())) {
                errorIndex = undefined;
                errors.length = 0;
            }
            tokens = parseUsage(event["usage"]);
            continue;
        }
        if (event["type"] === "error" || event["type"] === "turn.failed") {
            terminal_failed ||= event["type"] === "turn.failed";
            errorIndex = contents.length;
            completed = false;
            // 错误消息可能位于事件顶层或嵌套的错误记录中
            const nested = (event["error"] as Record<string, unknown> | undefined)?.["message"];
            let message: string | null = null;
            if (typeof event["message"] === "string") {
                message = event["message"];
            } else if (typeof nested === "string") {
                message = nested;
            }
            if (message) {
                errors.push(message);
            }
            continue;
        }
        if (event["type"] !== "item.completed") {
            // 只处理完成事件，避免重复记录同一条命令
            continue;
        }
        const item = event["item"] as Record<string, unknown> | undefined;
        if (!item) {
            continue;
        }
        if (item["type"] === "agent_message") {
            const text = item["text"];
            if (typeof text === "string" && text.length > 0) {
                contents.push(text);
            }
            continue;
        }
        if (item["type"] === "reasoning" && typeof item["text"] === "string") {
            traceParts.push(item["text"]);
            continue;
        }
        if (item["type"] === "command_execution") {
            // 只记录命令，省略可能含有密钥的输出
            const command = item["command"];
            if (typeof command === "string" && command.length > 0) {
                traceParts.push(`[codex ran] ${command}`);
            }
            continue;
        }
        // 忽略其他事件类型以兼容后续扩展
    }

    const agent_text = contents.join("\n");
    const trace = capText(traceParts.join("\n\n"), 20000);
    // 从错误事件和标准错误中识别认证失败
    const auth_reason = [...new Set([...errors, stderrContent].map(authFailureReason).filter(Boolean))].join("; ") || null;

    return {
        completed,
        terminal_failed: terminal_failed || errorIndex !== undefined,
        malformed_lines,
        agent_text,
        trace,
        tokens,
        session_id,
        error_reason: auth_reason ?? errors.find(modelRejected) ?? errors[0] ?? null,
        auth_reason,
    };
}

/**
 * 核对答复中的图片标记和真实文件位置
 * @param answer 完整答复
 * @param root 已解析的输出目录
 */
function imageFromAnswer(answer: string, root: string): string {
    const markers = [...answer.matchAll(/^\s*PARAX_IMAGE_SAVED=(.+)$/gm)].map((match) => match[1]!.trim());
    if (markers.length !== 1) {
        if (markers.length === 0) {
            throw new Error("Codex imagegen did not return the PARAX_IMAGE_SAVED marker");
        }
        throw new Error("Codex imagegen returned multiple PARAX_IMAGE_SAVED markers");
    }
    const candidate = markers[0]!;
    if (!isAbsolute(candidate)) {
        throw new Error("Codex imagegen marker must contain an absolute path");
    }
    let imagePath: string;
    try {
        imagePath = realpathSync(candidate);
    } catch {
        throw new Error("Codex imagegen marker points to a missing output file");
    }
    if (!imagePath.startsWith(`${root}${sep}`)) {
        throw new Error("Codex imagegen marker points outside the requested output directory");
    }
    if (!statSync(imagePath).isFile()) {
        throw new Error("Codex imagegen marker must point to a file");
    }
    return imagePath;
}

/**
 * 按原生范围评审、普通提问或续接会话选择命令参数
 * @param request 调用参数和可选评审范围
 * @param sessionId 要求续接的会话
 */
function run(request: AgentRequest & {scope?: string[]}, sessionId?: string) {
    const {repoRoot, scope, model, effort} = request;
    const readOnly = ["-c", 'sandbox_mode="read-only"'];
    let args: string[];
    if (sessionId) {
        args = ["resume", sessionId, "-", ...readOnly];
    } else if (scope) {
        args = ["review", ...scope, ...readOnly];
    } else {
        args = ["-", "-C", repoRoot, "-s", "read-only"];
    }
    const result = spawnWithTimeout([
        "codex", "exec", ...args, "-c", 'web_search="cached"', "--json",
        ...(effort ? ["-c", `model_reasoning_effort=${JSON.stringify(effort)}`] : []),
        ...(model ? ["--model", model] : []),
    ], request, codexChildEnv());
    return agentResult(result, analyzeCodexStreams(result.stdout, result.stderr, result.exitCode), sessionId);
}

export const codexDriver = {
    probe, probeModel, run, resume: (sessionId, request) => run(request, sessionId),
} satisfies AgentDriver & {probeModel: typeof probeModel};

/**
 * 按设计需求生成图片并返回 Codex 回执
 * @param prompt 图片需求
 * @param outputPath 最终图片路径
 * @param repoRoot 仓库根目录
 */
export function runCodexImagegenBrief(prompt: string, outputPath: string, repoRoot: string) {
    const wrappedPrompt = [
        "Use the current Codex host's built-in $imagegen skill for this request.",
        `Generate one new PNG image, then move or copy the selected result to this exact path: ${outputPath}`,
        "Replace the file at that path if it already exists; do not select an old image as the generated result.",
        `Your final completed response must contain exactly one line: PARAX_IMAGE_SAVED=${outputPath}`,
        "Do not emit that marker until the image file exists.",
        "",
        "Image brief:",
        prompt,
    ].join("\n");
    return runCodexImagegen(wrappedPrompt, outputPath, repoRoot);
}

/**
 * 执行调用方提供的完整图片请求并核对指定的 PNG 文件
 * @param prompt 含图片标记约定的原生请求
 * @param outputPath 目标文件
 * @param repoRoot 仓库根目录
 */
function runCodexImagegen(prompt: string, outputPath: string, repoRoot: string) {
    const check = probe();
    if (!check.available) {
        const status = check.exitCode === AGENT_CHECK_EXIT.AUTH_FAILED ? AGENT_RUN_STATUS.AUTH_FAILED : AGENT_RUN_STATUS.UNAVAILABLE;
        return {status, image_path: null, reason: check.reason};
    }
    if (check.reason) {
        console.error(check.reason);
    }
    let diagnostics: {malformed_lines: number; exit_code: number} | undefined;
    /**
     * 返回图片校验错误，保留已收到的进程诊断
     * @param reason 失败原因
     */
    function failure(reason: string) {
        return {status: AGENT_RUN_STATUS.FAILED, image_path: null, reason, ...diagnostics};
    }
    try {
        const timeoutMs = parseCodexTimeoutMs(process.env.CODEX_TIMEOUT_MS ?? DEFAULT_CODEX_TIMEOUT_MS);
        if (outputPath !== resolve(outputPath) || !outputPath.endsWith(".png")) {
            return failure("imagegen requires an absolute PNG output path");
        }
        const resolvedOutput = realpathSync(dirname(outputPath));
        if (!statSync(resolvedOutput).isDirectory()) {
            return failure("imagegen output parent is not a directory");
        }
        const exactOutput = join(resolvedOutput, basename(outputPath));
        const child = spawnWithTimeout([
            "codex", "exec", "-", "-C", repoRoot, "-s", "workspace-write", "--add-dir", resolvedOutput,
            "-c", 'web_search="cached"', "--json",
        ], {prompt, repoRoot, timeoutMs}, codexChildEnv());
        const analysis = analyzeCodexStreams(child.stdout, child.stderr, child.exitCode);
        diagnostics = {malformed_lines: analysis.malformed_lines, exit_code: child.exitCode};
        if (child.exitCode !== 0 || analysis.terminal_failed || !analysis.completed) {
            const stderr_tail = child.stderr.trim().slice(-500) || null;
            let status: typeof AGENT_RUN_STATUS[keyof typeof AGENT_RUN_STATUS];
            if (child.unavailable) {
                status = AGENT_RUN_STATUS.UNAVAILABLE;
            } else if (child.timedOut) {
                status = AGENT_RUN_STATUS.TIMEOUT;
            } else if (analysis.auth_reason) {
                status = AGENT_RUN_STATUS.AUTH_FAILED;
            } else {
                status = AGENT_RUN_STATUS.FAILED;
            }
            const reason = child.timedOut ? `Codex imagegen exceeded ${timeoutMs}ms`
                : analysis.error_reason || stderr_tail || "Codex imagegen did not complete";
            return {status, reason, stderr_tail, image_path: null, ...diagnostics};
        }
        const imagePath = imageFromAnswer(analysis.agent_text, resolvedOutput);
        if (imagePath !== exactOutput) {
            return failure("Codex imagegen did not save the exact requested output path");
        }
        if (readImageMetadata(imagePath).mimeType !== "image/png") {
            return failure("Codex imagegen output is not a PNG image");
        }
        return {status: AGENT_RUN_STATUS.OK, image_path: imagePath, ...diagnostics};
    } catch (error) {
        return failure((error as Error).message);
    }
}
