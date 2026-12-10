/**
 * @fileoverview 探测、调用并解析本地 Codex 命令行工具
 */

import {execFileSync, spawnSync} from "node:child_process";
import {readFileSync, realpathSync, statSync} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, isAbsolute, join, resolve, sep} from "node:path";

import {readImageMetadata} from "../lib/image-metadata.ts";
import {getConfigValue} from "./parax-config.ts";
import {assertAbsoluteStateRoot, deriveSlug, projectDir} from "./parax-slug.ts";
import {expandTilde, writeJson} from "../lib/jsonl-store.ts";
import {writeFileAtomic} from "../lib/file-transaction.ts";

// Codex 环境探测的统一结果
interface CheckResult {
    available: boolean;
    exitCode: number;
    reason?: string;
    version?: string;
    model_status?: "MODEL_OK" | "MODEL_UNUSABLE" | "MODEL_PROBE_INCONCLUSIVE";
}

// Codex 探测结果对应的退出码
const CHECK_RESULT = {
    AVAILABLE: 0,
    NOT_INSTALLED: 1,
    AUTH_FAILED: 2,
    PROBE_ERROR: 4,
} as const;

// 已知会在标准输入模式下卡死的 Codex 版本
const KNOWN_BAD_VERSIONS: string[] = ["0.120.0", "0.120.1", "0.120.2"];

// Codex 接受的推理深度档位，也是技能散文校验的运行时契约
const REASONING_EFFORTS: readonly string[] = [
    "none",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
];
// 默认推理深度
const DEFAULT_REASONING_EFFORT = "medium";

// Codex 调用可能返回的状态
export const CODEX_RUN_STATUS = {
    OK: "ok",
    AUTH_FAILED: "auth_failed",
    TIMEOUT: "timeout",
    NO_CONTENT: "no_content",
    FAILED: "failed",
    UNAVAILABLE: "unavailable",
} as const;
// Codex 调用状态的联合类型
type CodexRunStatus = (typeof CODEX_RUN_STATUS)[keyof typeof CODEX_RUN_STATUS];

// Codex 单次运行的令牌用量
interface CodexTokenUsage {
    input_tokens: number;
    cached_input_tokens?: number;
    output_tokens: number;
    reasoning_output_tokens?: number;
}

// Codex 事件流的标准化分析结果
interface CodexOutputAnalysis {
    has_content: boolean;
    completed: boolean;
    terminal_failed: boolean;
    malformed_lines: number;
    agent_text: string;
    // 只保留过程说明和命令，不收录命令输出
    trace: string;
    tokens: CodexTokenUsage | null;
    // 可用于恢复上下文的会话标识
    session_id: string | null;
    // 优先取事件流错误，缺失时再由调用方查看错误输出尾部
    error_reason: string | null;
    auth_reason: string | null;
}

// 过程记录的总字符上限
const TRACE_TOTAL_CAP = 20000;
// 错误输出尾部的保留字符数
const STDERR_TAIL_CAP = 500;

// 明确认定认证失败的文本标记
const AUTH_STRONG_MARKERS = [
    "failed to refresh token",
    "invalid_grant",
    "invalid_api_key",
    "not authenticated",
];

// 需要结合上下文判断的认证失败标记
const AUTH_WEAK_MARKERS = ["refresh_token", "exceeded retry limit"];
// 弱标记需要同时出现的认证上下文
const AUTH_CONTEXT = ["401", "unauthorized", "auth"];

/**
 * 提取可公开的认证失败标记，省略服务端消息中的凭据值
 * @param text 错误文本
 */
function authFailureReason(text: string): string | null {
    const clean = text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").toLowerCase();
    const markers = AUTH_STRONG_MARKERS.filter((marker) => clean.includes(marker));
    const weak = AUTH_WEAK_MARKERS.find((marker) => clean.includes(marker));
    if (weak && AUTH_CONTEXT.some((marker) => clean.includes(marker))) {
        markers.push(weak);
    }
    const http401 = /\b(?:http(?:\/[\d.]+)?|status(?:[ _-]?code)?)\W*(?:is\s+)?401\b|\b401\W+unauthorized\b|^\s*401\b/.test(clean);
    if (http401 || (markers.length && /\b401\b/.test(clean))) {
        markers.unshift(/\bunauthorized\b/.test(clean) ? "401 Unauthorized" : "401");
    }
    return markers.join(": ") || null;
}

/**
 * 探测 Codex 可执行文件是否存在
 * @returns 可执行文件探测结果
 */
function probeCodexBinary(): CheckResult {
    const path = Bun.which("codex");
    if (path) {
        return {
            available: true,
            exitCode: CHECK_RESULT.AVAILABLE,
            reason: `found at ${path}`,
        };
    }
    return {
        available: false,
        exitCode: CHECK_RESULT.NOT_INSTALLED,
        reason: "codex CLI not found on PATH",
    };
}

/**
 * 选择优先使用的 Codex 接口密钥
 * @returns 非空密钥，未配置时返回 null
 */
function preferredCodexApiKey(): string | null {
    const codexApiKey = (process.env["CODEX_API_KEY"] ?? "").trim();
    if (codexApiKey) {
        return codexApiKey;
    }
    const openAiApiKey = (process.env["OPENAI_API_KEY"] ?? "").trim();
    return openAiApiKey || null;
}

/**
 * 构建传给 Codex 子进程的认证环境
 * @returns 仅保留首选密钥的环境变量映射
 */
function codexChildEnv(): Record<string, string | undefined> {
    const childEnv: Record<string, string | undefined> = {...process.env};
    delete childEnv["CODEX_API_KEY"];
    delete childEnv["OPENAI_API_KEY"];
    const apiKey = preferredCodexApiKey();
    if (apiKey) {
        childEnv["CODEX_API_KEY"] = apiKey;
    }
    return childEnv;
}

/**
 * 探测 Codex 是否具备可用认证来源
 * @returns 认证探测结果
 */
function probeCodexAuth(): CheckResult {
    // 仅含空白的密钥视为未配置
    if (preferredCodexApiKey()) {
        return {
            available: true,
            exitCode: CHECK_RESULT.AVAILABLE,
            reason: "auth via API key (stable — no re-login across restarts)",
        };
    }
    // Codex 默认从 CODEX_HOME 读取登录信息，未配置时退回用户主目录
    const codexHome = process.env.CODEX_HOME?.trim() || join(homedir(), ".codex");
    try {
        if (statSync(join(codexHome, "auth.json")).isFile()) {
            return {
                available: true,
                exitCode: CHECK_RESULT.AVAILABLE,
                reason: "login token file exists; authentication is not live-verified",
            };
        }
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            return {available: false, exitCode: CHECK_RESULT.AUTH_FAILED, reason: `cannot inspect auth source: ${(error as Error).message}`};
        }
    }
    return {
        available: false,
        exitCode: CHECK_RESULT.AUTH_FAILED,
        reason: "no auth: run `codex login`, or set OPENAI_API_KEY / CODEX_API_KEY (no re-login)",
    };
}

/**
 * 探测 Codex 版本并提示已知问题
 * @returns 版本探测结果
 */
function probeCodexVersion(): CheckResult {
    let raw: string | null = null;
    try {
        const result = Bun.spawnSync(["codex", "--version"], {
            stdout: "pipe",
            stderr: "pipe",
        });
        if (result.exitCode === 0) {
            raw = result.stdout.toString().trim();
        }
    } catch {
        // 版本查询无法运行时按查不到版本处理
    }
    if (!raw) {
        return {available: true, exitCode: CHECK_RESULT.AVAILABLE, reason: "could not determine version — proceeding"};
    }
    const match = raw.match(/(\d+\.\d+\.\d+)/);
    if (!match?.[1]) {
        return {
            available: true,
            exitCode: CHECK_RESULT.AVAILABLE,
            reason: `could not parse version from "${raw}" — proceeding`,
            version: raw
        };
    }
    const version = match[1];
    if (KNOWN_BAD_VERSIONS.includes(version)) {
        return {
            available: true,
            exitCode: CHECK_RESULT.AVAILABLE,
            reason: `WARN: known-bad version ${version} (stdin deadlock); upgrade the Codex CLI`,
            version
        };
    }
    return {available: true, exitCode: CHECK_RESULT.AVAILABLE, version};
}

/**
 * 依次探测可执行文件、认证和版本
 * @returns 综合可用性结果
 */
function probeCodex(): CheckResult {
    const binary = probeCodexBinary();
    if (!binary.available) {
        return binary;
    }
    const auth = probeCodexAuth();
    if (!auth.available) {
        return auth;
    }
    return probeCodexVersion();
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

/**
 * 判断错误是否明确指出模型不可用或无权访问
 * @param text Codex 返回的错误文本
 */
function modelRejected(text: string): boolean {
    return /\bunsupported model\b(?!\s+(?:provider|metadata|configuration)\b)|\bmodel(?:\s+(?:["'`][^"'`\r\n]+["'`]|(?!(?:metadata|provider|configuration)\b)[\w./:-]+))?\s+(?:(?:is|was)\s+)?(?:not supported|not found|does not exist|access denied)\b|\bmodel_not_found\b/i.test(text)
        || /\b(?:no access to|do not have access to|not permitted to use|permission denied for)\s+(?:the\s+)?model\s+(?:["'`][^"'`\r\n]+["'`]|[\w./:-]+)/i.test(text);
}

/**
 * 对显式入口的模型做限时请求并维护默认模型缓存
 * @param model 本次明确指定的模型
 */
function probeCodexModel(model?: string): CheckResult {
    assertAbsoluteStateRoot();
    const codexHome = process.env.CODEX_HOME?.trim() || join(homedir(), ".codex");
    const cache = join(process.env.PARAX_STATE_ROOT || join(homedir(), ".parax"), ".codex-model-probe");
    const now = Math.floor(Date.now() / 1000);
    let times: string | undefined;
    let warning = "";
    if (!model && !preferredCodexApiKey()) {
        try {
            times = `${modelFileTime(join(codexHome, "config.toml"))}-${modelFileTime(join(codexHome, "auth.json"))}`;
            const match = /^(MODEL_OK|MODEL_UNUSABLE) (\d+) (\d+-\d+)\n$/.exec(readFileSync(cache, "utf8"));
            if (match) {
                const age = now - Number(match[2]);
                const ttl = match[1] === "MODEL_OK" ? 3600 : 900;
                if (Number.isFinite(age) && age >= 0 && age < ttl && match[3] === times) {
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
    let result: ReturnType<typeof Bun.spawnSync>;
    const startedAt = performance.now();
    try {
        result = Bun.spawnSync([
            "codex", "exec", "-", "--skip-git-repo-check", "-s", "read-only",
            "-c", 'web_search="cached"', ...(model ? ["--model", model] : []),
        ], {stdin: Buffer.from("Reply OK"), stdout: "pipe", stderr: "pipe", timeout: 30_000,
            killSignal: "SIGKILL", env: codexChildEnv()});
    } catch (error) {
        return {available: true, exitCode: 0, model_status: "MODEL_PROBE_INCONCLUSIVE",
            reason: `model probe failed: ${(error as Error).message}${warning}`};
    }
    const timedOut = result.signalCode === "SIGKILL" && performance.now() - startedAt >= 30_000;
    const output = `${result.stdout?.toString() ?? ""}\n${result.stderr?.toString() ?? ""}`.trim();
    const rejected = modelRejected(output);
    const model_status = result.exitCode === 0 ? "MODEL_OK" : rejected && !result.signalCode ? "MODEL_UNUSABLE" : "MODEL_PROBE_INCONCLUSIVE";
    if (times && model_status !== "MODEL_PROBE_INCONCLUSIVE") {
        try {
            writeFileAtomic(cache, `${model_status} ${now} ${times}\n`);
        } catch (error) {
            warning += `; model cache not saved: ${(error as Error).message}`;
        }
    }
    return {available: model_status !== "MODEL_UNUSABLE", exitCode: model_status === "MODEL_UNUSABLE" ? 1 : 0,
        model_status, reason: `${model_status}${result.exitCode === 0 ? "" : ` (${timedOut ? "timeout after 30000ms" : result.signalCode || `exit ${result.exitCode}`}): ${capText(output, STDERR_TAIL_CAP)}`}${warning}`};
}

/**
 * 解析 Codex 的逐行事件输出和错误输出
 * @param stdout 标准输出内容
 * @param stderrContent 错误输出内容
 * @param exitCode 实际退出码，仅解析图片标记时省略
 * @returns 标准化的输出分析
 */
function analyzeCodexStreams(stdout: string, stderrContent: string, exitCode?: number | null): CodexOutputAnalysis {
    const lines = stdout.split("\n").filter((line) => line.trim() !== "");
    let completed = false;
    let terminal_failed = false;
    let errorIndex: number | undefined;
    let malformed_lines = 0;
    const contents: string[] = [];
    const traceParts: string[] = [];
    let tokens: CodexTokenUsage | null = null;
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
            /*
             * 每项会发送开始和完成事件，只处理完成事件，避免过程记录中的命令重复
             */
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
            /*
             * 只记录 Codex 执行的命令，不记录可能包含环境变量或密钥等敏感值的命令输出
             */
            const command = item["command"];
            if (typeof command === "string" && command.length > 0) {
                traceParts.push(`[codex ran] ${command}`);
            }
            continue;
        }
        // 忽略其他事件类型以兼容后续扩展
    }

    const agent_text = contents.join("\n");
    const has_content = agent_text.trim().length > 0;
    const trace = capText(traceParts.join("\n\n"), TRACE_TOTAL_CAP);
    /*
     * 认证失败既可能出现在错误通道中，也可能以 401 等内容夹在正常输出里，因此同时检查两处
     */
    const auth_reason = [...new Set([...errors, stderrContent].map(authFailureReason).filter(Boolean))].join("; ") || null;

    return {
        has_content,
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
 * 从 Codex 事件流中提取唯一的图片输出路径
 * @param stdout 标准输出内容
 * @param outputDir 允许写入的输出目录
 * @returns 图片真实路径和无法解析的行数
 */
export function parseCodexImagegenOutput(
    stdout: string,
    outputDir: string,
): {imagePath: string; malformedLines: number} {
    const analysis = analyzeCodexStreams(stdout, "");
    return {imagePath: imageFromAnswer(analysis.agent_text, realpathSync(outputDir)), malformedLines: analysis.malformed_lines};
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
 * 将文本限制在指定长度并标记截断
 * @param text 原始文本
 * @param cap 最大字符数
 * @returns 原文或截断后的文本
 */
function capText(text: string, cap: number): string {
    if (text.length > cap) {
        return `${text.slice(0, cap)}…[truncated]`;
    }
    return text;
}

/**
 * 解析完整且有限的令牌用量
 * @param raw 原始用量值
 * @returns 实际返回的用量，必需字段缺失或数值无效时返回 null
 */
function parseUsage(raw: unknown): CodexTokenUsage | null {
    if (!raw || typeof raw !== "object") {
        return null;
    }
    const usage = raw as Record<string, unknown>;
    const required = ["input_tokens", "output_tokens"] as const;
    const optional = ["cached_input_tokens", "reasoning_output_tokens"] as const;
    const keys = [...required, ...optional.filter((key) => usage[key] !== undefined)];
    if (keys.some((key) => typeof usage[key] !== "number" || !Number.isFinite(usage[key]) || (usage[key] as number) < 0)) {
        return null;
    }
    return Object.fromEntries(keys.map((key) => [key, usage[key]])) as unknown as CodexTokenUsage;
}

/**
 * 读取本次业务调用的有效时限
 */
function timeoutBudget(): number {
    const ms = Number(process.env.CODEX_TIMEOUT_MS ?? 300_000);
    if (!Number.isFinite(ms) || ms <= 0) {
        throw new Error("CODEX_TIMEOUT_MS must be a positive finite number");
    }
    return ms;
}

/**
 * 执行 Codex 并把标准化结果写到标准输出
 * @param codexArgv 拼好的完整 codex 命令（run 和 resume 的差异部分由调用处拼好）
 * @param mode 本次调用的用途标签（review、challenge 或 consult），原样写回结果，供调用处区分
 * @param prompt 要问 codex 的内容，从标准输入传给它
 * @param repoRoot 运行 Codex 和定位会话存档的仓库根目录
 * @param requestedId 续接请求指定的会话编号
 * @returns 退出码：成功为 0，其余为 1
 */
function execCodexToStdout(
    codexArgv: string[],
    mode: string,
    prompt: string,
    repoRoot: string,
    requestedId?: string,
): number {
    // 认证方式决定失败后的恢复提示
    const hasApiKey = preferredCodexApiKey() !== null;

    const probe = probeCodex();
    if (!probe.available) {
        const status = probe.exitCode === CHECK_RESULT.AUTH_FAILED ? CODEX_RUN_STATUS.AUTH_FAILED : CODEX_RUN_STATUS.UNAVAILABLE;
        process.stdout.write(JSON.stringify({status, mode, agent_text: "",
            auth_failed: status === CODEX_RUN_STATUS.AUTH_FAILED, reason: probe.reason}));
        return 1;
    }
    if (probe.reason) {
        process.stderr.write(`${probe.reason}\n`);
    }

    const TIMEOUT_MS = timeoutBudget();
    let stdout = "";
    let stderrOut = "";
    let exitCode = -1;
    let signalCode: string | null = null;
    let timedOut: boolean;
    const startedAt = performance.now();

    try {
        /*
         * 超时使用 Codex 无法忽略的 SIGKILL，避免卡死持续占用会话；强制结束时的空退出码和信号供后续识别超时
         */
        const result = Bun.spawnSync(codexArgv, {
            stdin: Buffer.from(prompt),
            stdout: "pipe",
            stderr: "pipe",
            timeout: TIMEOUT_MS,
            killSignal: "SIGKILL",
            env: codexChildEnv(),
            cwd: repoRoot,
        });
        timedOut = result.signalCode === "SIGKILL" && performance.now() - startedAt >= TIMEOUT_MS;
        stdout = result.stdout ? result.stdout.toString() : "";
        stderrOut = result.stderr ? result.stderr.toString() : "";
        exitCode = result.exitCode ?? -1;
        signalCode = result.signalCode ?? null;
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        process.stdout.write(
            JSON.stringify({
                status: CODEX_RUN_STATUS.UNAVAILABLE,
                mode,
                reason: `spawn failed: ${message}`,
            }),
        );
        return 1;
    }

    // 报错输出的末尾始终一起带回，超时或失败时调用方能看到原文
    const stderr_tail = stderrOut.trim() ? stderrOut.trim().slice(-STDERR_TAIL_CAP) : null;


    const analysis = analyzeCodexStreams(stdout, stderrOut, exitCode);
    const wrongSession = requestedId !== undefined && analysis.session_id !== requestedId;
    let status: CodexRunStatus;
    // 认证失败只在本轮没有成功时定性
    if (timedOut) {
        status = CODEX_RUN_STATUS.TIMEOUT;
    } else if (analysis.auth_reason && (exitCode !== 0 || analysis.terminal_failed || !analysis.completed)) {
        status = CODEX_RUN_STATUS.AUTH_FAILED;
    } else if (exitCode !== 0 || analysis.terminal_failed || (analysis.completed && wrongSession)) {
        status = CODEX_RUN_STATUS.FAILED;
    } else if (!analysis.has_content) {
        status = CODEX_RUN_STATUS.NO_CONTENT;
    } else if (!analysis.completed) {
        status = CODEX_RUN_STATUS.FAILED;
    } else {
        status = CODEX_RUN_STATUS.OK;
    }

    /*
     * 认证失败返回补救提示，普通失败优先采用 Codex 错误事件并在缺失时提示查看 stderr_tail；
     * 无内容且存在无法解析的行时说明输出格式可能变化，其余状态直接使用状态名
     */
    let reason: string;
    if (status === CODEX_RUN_STATUS.TIMEOUT) {
        reason = `codex exec exceeded ${TIMEOUT_MS}ms (killed by ${signalCode})`;
    } else if (status === CODEX_RUN_STATUS.AUTH_FAILED) {
        if (hasApiKey) {
            reason = [
                "codex auth failed at run time — the API key",
                "(CODEX_API_KEY/OPENAI_API_KEY) was rejected; check or replace it",
            ].join(" ");
        } else {
            reason = [
                "codex auth failed at run time (login token likely expired) —",
                "run `codex login`, or set OPENAI_API_KEY / CODEX_API_KEY to avoid re-login",
            ].join(" ");
        }
        reason = `${analysis.auth_reason}: ${reason}`;
    } else if (status === CODEX_RUN_STATUS.FAILED) {
        reason = signalCode
            ? `codex killed by ${signalCode} before the ${TIMEOUT_MS}ms budget; not a timeout`
            : analysis.error_reason ?? (!analysis.completed ? "missing turn.completed event; see stderr_tail" : "failed; see stderr_tail");
    } else if (status === CODEX_RUN_STATUS.NO_CONTENT) {
        if (analysis.malformed_lines > 0) {
            reason = [
                `no_content (${analysis.malformed_lines} unparseable output lines —`,
                "codex JSON output format may have drifted)",
            ].join(" ");
        } else {
            reason = CODEX_RUN_STATUS.NO_CONTENT;
        }
    } else {
        reason = status;
    }

    if (wrongSession) {
        reason = exitCode === 0 && analysis.completed && !analysis.terminal_failed
            ? "resume session ID not verified" : `${reason}; resume session ID not verified`;
    }

    /*
     * 仅在 CODEX_SAVE_SESSION=1 时保存会话，默认关闭以免自动调用覆盖手动续聊的记录
     */
    let session_saved = false;
    if (
        process.env["CODEX_SAVE_SESSION"] === "1"
        && mode === "consult"
        && process.env.PARAX_CODEX_EXPLICIT === "1"
        && status === CODEX_RUN_STATUS.OK
        && analysis.session_id
        && SESSION_ID_RE.test(analysis.session_id)
    ) {
        session_saved = saveSession(repoRoot, analysis.session_id);
    }

    process.stdout.write(
        JSON.stringify({
            status,
            mode,
            agent_text: analysis.agent_text,
            trace: analysis.trace,
            tokens: analysis.tokens,
            session_id: analysis.session_id,
            session_saved,
            stderr_tail,
            malformed_lines: analysis.malformed_lines,
            // 只按最终判定取值，成功时报错输出里偶然出现认证字样也不会标成认证失败
            auth_failed: status === CODEX_RUN_STATUS.AUTH_FAILED,
            exit_code: exitCode,
            reason
        }),
    );
    return status === CODEX_RUN_STATUS.OK ? 0 : 1;
}

/**
 * 执行 Codex 图片生成并输出标准化结果
 * @param prompt 图片需求
 * @param outputPath 最终图片的准确路径
 * @param repoRoot 仓库最上层目录
 * @returns 成功时为零，否则为一
 */
export function execCodexImagegenToStdout(prompt: string, outputPath: string, repoRoot: string): number {
    const probe = probeCodex();
    if (!probe.available) {
        process.stdout.write(JSON.stringify({
            status: probe.exitCode === CHECK_RESULT.AUTH_FAILED ? CODEX_RUN_STATUS.AUTH_FAILED : CODEX_RUN_STATUS.UNAVAILABLE,
            image_path: null, reason: probe.reason ?? "Codex imagegen unavailable",
        }));
        return 1;
    }
    if (probe.reason) {
        process.stderr.write(`${probe.reason}\n`);
    }
    let resolvedOutput: string;
    let exactOutput: string;
    let timeoutMs: number;
    try {
        timeoutMs = timeoutBudget();
        if (!isAbsolute(outputPath) || outputPath !== resolve(outputPath) || !outputPath.endsWith(".png")) {
            throw new Error("imagegen requires an absolute PNG output path");
        }
        resolvedOutput = realpathSync(dirname(outputPath));
        if (!statSync(resolvedOutput).isDirectory()) {
            throw new Error("imagegen output parent is not a directory");
        }
        exactOutput = join(resolvedOutput, basename(outputPath));
    } catch (error) {
        process.stdout.write(JSON.stringify({
            status: CODEX_RUN_STATUS.FAILED,
            image_path: null,
            reason: (error as Error).message,
        }));
        return 1;
    }
    const wrappedPrompt = [
        "Use the current Codex host's built-in $imagegen skill for this request.",
        `Generate one new PNG image, then move or copy the selected result to this exact path: ${exactOutput}`,
        "Replace the file at that path if it already exists; do not select an old image as the generated result.",
        `Your final completed response must contain exactly one line: PARAX_IMAGE_SAVED=${exactOutput}`,
        "Do not emit that marker until the image file exists.",
        "",
        "Image brief:",
        prompt,
    ].join("\n");
    const startedAt = performance.now();
    let result: ReturnType<typeof Bun.spawnSync>;
    try {
        result = Bun.spawnSync([
            "codex", "exec", "-", "-C", repoRoot,
            "-s", "workspace-write", "--add-dir", resolvedOutput,
            "-c", "web_search=\"cached\"", "--json",
        ], {
            stdin: Buffer.from(wrappedPrompt),
            stdout: "pipe",
            stderr: "pipe",
            timeout: timeoutMs,
            killSignal: "SIGKILL",
            env: codexChildEnv(),
        });
    } catch (error) {
        process.stdout.write(JSON.stringify({
            status: CODEX_RUN_STATUS.UNAVAILABLE,
            image_path: null,
            reason: `spawn failed: ${(error as Error).message}`,
        }));
        return 1;
    }
    const timedOut = result.signalCode === "SIGKILL" && performance.now() - startedAt >= timeoutMs;
    const stderr = result.stderr?.toString().trim() || "";
    const analysis = analyzeCodexStreams(result.stdout?.toString() ?? "", stderr, result.exitCode);
    if (result.exitCode !== 0 || analysis.terminal_failed || !analysis.completed) {
        const status = timedOut ? CODEX_RUN_STATUS.TIMEOUT : analysis.auth_reason ? CODEX_RUN_STATUS.AUTH_FAILED : CODEX_RUN_STATUS.FAILED;
        process.stdout.write(JSON.stringify({status, image_path: null,
            reason: timedOut ? `Codex imagegen exceeded ${timeoutMs}ms` : analysis.error_reason || stderr.slice(-STDERR_TAIL_CAP) || "Codex imagegen did not complete",
            stderr_tail: stderr.slice(-STDERR_TAIL_CAP) || null, malformed_lines: analysis.malformed_lines, exit_code: result.exitCode ?? -1}));
        return 1;
    }
    try {
        const imagePath = imageFromAnswer(analysis.agent_text, resolvedOutput);
        if (imagePath !== exactOutput) {
            throw new Error("Codex imagegen did not save the exact requested output path");
        }
        if (readImageMetadata(imagePath).mimeType !== "image/png") {
            throw new Error("Codex imagegen output is not a PNG image");
        }
        process.stdout.write(JSON.stringify({status: CODEX_RUN_STATUS.OK, image_path: imagePath,
            malformed_lines: analysis.malformed_lines, exit_code: result.exitCode}));
        return 0;
    } catch (error) {
        process.stdout.write(JSON.stringify({
            status: CODEX_RUN_STATUS.FAILED,
            image_path: null,
            reason: (error as Error).message,
            malformed_lines: analysis.malformed_lines,
            exit_code: result.exitCode ?? 0,
        }));
        return 1;
    }
}

/**
 * 保存可恢复的 Codex 会话标识
 * @param repoRoot 仓库最上层目录
 * @param sessionId 会话标识
 * @returns 是否保存成功
 */
function saveSession(repoRoot: string, sessionId: string): boolean {
    try {
        assertAbsoluteStateRoot();
        const branch = execFileSync("git", ["branch", "--show-current"], {cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]}).trim() || "HEAD";
        const file = expandTilde(`${projectDir(deriveSlug(repoRoot))}/codex-session.json`);
        const record = {session_id: sessionId, branch, saved_at: new Date().toISOString()};
        writeJson(file, record);
        return true;
    } catch (error) {
        process.stderr.write(`consult session not saved: ${(error as Error).message}\n`);
        return false;
    }
}

/**
 * 判断付费 Codex 评审是否被总开关禁用
 * @returns 是否应阻止评审调用
 */
function codexReviewsBlocked(): boolean {
    return process.env.PARAX_CODEX_EXPLICIT !== "1" && getConfigValue("codex_reviews") === "disabled";
}

// CLI 接受的子命令，也是技能散文校验的运行时契约
export const CODEX_SUBCOMMANDS = [
    "probe",
    "detect",
    "run",
    "resume",
] as const;
// 单个 Codex 子命令
type CodexSubcommand = (typeof CODEX_SUBCOMMANDS)[number];

// 可恢复会话标识格式
const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 各子命令规范化后的参数
type CodexArgs =
    | {cmd: "probe" | "detect"; model?: string; ignoredArgs: string[]}
    | {cmd: "run"; mode: string; effort: string; model?: string; scope?: string[]; ignoredArgs: string[]}
    | {cmd: "resume"; sessionId: string; effort?: string; model?: string; ignoredArgs: string[]};

// Codex 参数解析的成功或失败结果
type CodexArgvParseResult =
    | {ok: true; value: CodexArgs}
    | {ok: false; error: string; mode?: string};

/**
 * 判断参数是否为文档占位符
 * @param value 待检查的参数值
 * @returns 值是否为占位符
 */
function isPlaceholder(value: string): boolean {
    return /^[<{$]/.test(value) || value.includes("{{");
}

/**
 * 解析 Codex 命令的完整参数
 * @param argv 原始参数序列
 * @param options 解析选项
 * @returns 解析后的参数或错误信息
 */
export function parseCodexArgv(
    argv: readonly string[],
    options: {allowPlaceholders?: boolean} = {},
): CodexArgvParseResult {
    const [rawCommand = "", ...rawArgs] = argv;
    const args: string[] = [];
    let model: string | undefined;
    let scope: string[] | undefined;
    /**
     * 给参数错误附上已经识别的调用模式
     * @param error 参数诊断
     */
    const invalid = (error: string): CodexArgvParseResult => ({ok: false, error,
        ...(rawCommand === "run" && args[0] ? {mode: args[0]} : {})});
    for (let index = 0; index < rawArgs.length; index++) {
        const flag = rawArgs[index]!;
        if (["--model", "-m", "--base", "--commit", "--uncommitted"].includes(flag)) {
            const value = flag === "--uncommitted" ? undefined : rawArgs[++index];
            if (flag !== "--uncommitted" && (!value || value.startsWith("-"))) {
                return invalid(`${flag} requires a value`);
            }
            if (flag === "--model" || flag === "-m") {
                model = value;
            } else {
                if (scope) {
                    return invalid("Review scopes are mutually exclusive");
                }
                scope = value ? [flag, value] : [flag];
            }
        } else if (flag.startsWith("-") && !(options.allowPlaceholders && isPlaceholder(flag))) {
            return invalid(`unknown option "${flag}"`);
        } else {
            args.push(flag);
        }
    }
    if (scope && (rawCommand !== "run" || args[0] !== "review")) {
        return invalid("scope flags require run review");
    }
    if (!(CODEX_SUBCOMMANDS as readonly string[]).includes(rawCommand)) {
        return {
            ok: false,
            error: `unknown subcommand (${CODEX_SUBCOMMANDS.join(" | ")})`,
        };
    }
    const command = rawCommand as CodexSubcommand;
    if (command === "probe" || command === "detect") {
        return {ok: true, value: {cmd: command, ...(model ? {model} : {}), ignoredArgs: args}};
    }
    if (command === "run") {
        const mode = args[0] ?? "consult";
        const effort = args[1] ?? DEFAULT_REASONING_EFFORT;
        const placeholderAllowed = options.allowPlaceholders && isPlaceholder(effort);
        if (!placeholderAllowed && !REASONING_EFFORTS.includes(effort)) {
            return invalid(`invalid reasoning effort "${effort}"; valid: ${REASONING_EFFORTS.join(" / ")}`);
        }
        return {
            ok: true,
            value: {cmd: command, mode, effort, ...(model ? {model} : {}), ...(scope ? {scope} : {}), ignoredArgs: args.slice(2)},
        };
    }
    const sessionId = args[0] ?? "";
    const placeholderAllowed = options.allowPlaceholders && isPlaceholder(sessionId);
    if (!placeholderAllowed && !SESSION_ID_RE.test(sessionId)) {
        return {
            ok: false,
            error: sessionId
                ? `invalid session id "${sessionId}" (expect a UUID from the session file)`
                : "resume requires a session id: bun parax-codex.ts resume <session-id> (prompt on stdin)",
        };
    }
    const effort = args[1];
    if (effort && !REASONING_EFFORTS.includes(effort) && !(options.allowPlaceholders && isPlaceholder(effort))) {
        return {ok: false, error: `invalid reasoning effort "${effort}"`};
    }
    return {
        ok: true,
        value: {cmd: command, sessionId, ...(effort ? {effort} : {}), ...(model ? {model} : {}), ignoredArgs: args.slice(2)},
    };
}

/**
 * 分派 Codex 子命令并输出结果
 * @param argv 原始参数序列
 * @returns 子命令退出码
 */
function dispatch(argv: readonly string[]): number {
    const rawCommand = argv[0] ?? "";
    if (!(CODEX_SUBCOMMANDS as readonly string[]).includes(rawCommand)) {
        process.stderr.write(`codex: unknown subcommand (${CODEX_SUBCOMMANDS.join(" | ")})\n`);
        return 1;
    }
    const parsed = parseCodexArgv(argv);
    const mode = !parsed.ok ? parsed.mode ?? "consult" : parsed.value.cmd === "run" ? parsed.value.mode : "consult";
    if ((rawCommand === "run" || rawCommand === "resume") && codexReviewsBlocked()) {
        process.stdout.write(JSON.stringify({status: CODEX_RUN_STATUS.UNAVAILABLE, mode,
            reason: 'codex_reviews disabled; re-enable: bun "${PARAX_ROOT}/bin/parax-config.ts" set codex_reviews enabled (explicit /codex bypasses)'}));
        return 1;
    }
    if (!parsed.ok) {
        process.stdout.write(JSON.stringify({status: CODEX_RUN_STATUS.UNAVAILABLE, mode, reason: parsed.error}));
        return 1;
    }
    const args = parsed.value;
    switch (args.cmd) {
        case "probe": {
            try {
                const binary = probeCodexBinary();
                if (!binary.available) {
                    process.stdout.write(JSON.stringify(binary));
                    return CHECK_RESULT.NOT_INSTALLED;
                }
                const auth = probeCodexAuth();
                if (!auth.available) {
                    process.stdout.write(JSON.stringify(auth));
                    return CHECK_RESULT.AUTH_FAILED;
                }
                const model = process.env.PARAX_CODEX_EXPLICIT === "1" ? probeCodexModel(args.model) : undefined;
                const version = probeCodexVersion();
                const result = model ? {...version, ...model, reason: [model.reason, version.reason].filter(Boolean).join("; ")} : version;
                process.stdout.write(JSON.stringify(result));
                return result.exitCode;
            } catch (error: unknown) {
                const message = error instanceof Error ? error.message : String(error);
                process.stdout.write(
                    JSON.stringify({
                        available: false,
                        exitCode: CHECK_RESULT.PROBE_ERROR,
                        reason: `probe error: ${message}`,
                    }),
                );
                return CHECK_RESULT.PROBE_ERROR;
            }
        }
        case "detect": {
            const cwd = process.env.REPO_ROOT || process.cwd();
            /**
             * 在当前仓库执行查询，可选引用缺席时继续选择基线
             * @param args Git 参数
             * @param optional 是否允许退出码一表示未找到引用
             */
            function git(args: string[], optional = false): string {
                const result = spawnSync("git", args, {cwd, encoding: "utf8"});
                if (optional && result.status === 1) {
                    return "";
                }
                if (result.status !== 0) {
                    throw result.error ?? new Error(result.stderr.trim() || `git ${args.join(" ")} exited ${result.status}`);
                }
                return result.stdout.trim();
            }
            try {
                const requested = process.env.BASE_BRANCH?.trim();
                const origin = requested ? "" : git(["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"], true).replace(/^refs\/remotes\/origin\//, "");
                const candidates = requested ? [`origin/${requested}`, requested] : [...(origin ? [`origin/${origin}`, origin] : []), "origin/main", "origin/master", "main", "master"];
                const base = candidates.find((ref) => ref && git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], true));
                const ancestor = git(["merge-base", base ?? requested ?? "main", "HEAD"]);
                const committed = git(["diff", "--name-only", ancestor, "HEAD", "--"]);
                const working = git(["--no-optional-locks", "status", "--porcelain", "--untracked-files=normal"]);
                const diffExists = Boolean(committed || working);
                process.stdout.write(JSON.stringify({diff_exists: diffExists, suggested_mode: diffExists ? "review" : "ask"}));
                return 0;
            } catch (error) {
                process.stdout.write(JSON.stringify({reason: `cannot read branch diff: ${(error as Error).message}`}));
                return 1;
            }
        }
        case "run": {
            const prompt = args.scope && process.stdin.isTTY ? "" : readFileSync(0, "utf8");
            const repoRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], {
                cwd: process.env.REPO_ROOT || process.cwd(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
            }).trim();
            if (args.scope && prompt.trim()) {
                process.stdout.write(JSON.stringify({status: CODEX_RUN_STATUS.UNAVAILABLE, mode: args.mode, reason: "native Review scope cannot include a prompt"}));
                return 1;
            }
            if (args.scope) {
                return execCodexToStdout([
                    "codex", "exec", "review", ...args.scope, "-c", 'sandbox_mode="read-only"',
                    "-c", `model_reasoning_effort="${args.effort}"`, "-c", 'web_search="cached"',
                    "--json", ...(args.model ? ["--model", args.model] : []),
                ], args.mode, "", repoRoot);
            }
            return execCodexToStdout(
                [
                    "codex",
                    "exec",
                    "-",
                    "-C",
                    repoRoot,
                    "-s",
                    "read-only",
                    "-c",
                    `model_reasoning_effort="${args.effort}"`,
                    "-c",
                    "web_search=\"cached\"",
                    "--json",
                    ...(args.model ? ["--model", args.model] : []),
                ],
                args.mode,
                prompt,
                repoRoot,
            );
        }
        case "resume": {
            const prompt = readFileSync(0, "utf8");
            const repoRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], {
                cwd: process.env.REPO_ROOT || process.cwd(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
            }).trim();
            /*
             * 恢复模式从标准输入接收提示并通过工作目录定位仓库，沙箱与联网能力仍逐次显式声明
             */
            return execCodexToStdout(
                [
                    "codex",
                    "exec",
                    "resume",
                    args.sessionId,
                    "-",
                    "-c",
                    "sandbox_mode=\"read-only\"",
                    "-c",
                    "web_search=\"cached\"",
                    "--json",
                    ...(args.effort ? ["-c", `model_reasoning_effort="${args.effort}"`] : []),
                    ...(args.model ? ["--model", args.model] : []),
                ],
                "consult",
                prompt,
                repoRoot,
                args.sessionId,
            );
        }
    }
}

/**
 * 运行命令行入口并退出进程
 * @returns 无返回值
 */
function main(): void {
    try {
        if (process.env.HOME === "") {
            process.env.HOME = homedir();
        }
        process.exitCode = dispatch(process.argv.slice(2));
    } catch (error) {
        process.stdout.write(JSON.stringify({status: CODEX_RUN_STATUS.UNAVAILABLE,
            reason: `Codex operation failed: ${(error as Error).message}`}));
        process.exitCode = 1;
    }
}

if (import.meta.main) {
    main();
}
