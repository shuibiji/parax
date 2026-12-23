/**
 * @fileoverview 选择唯一外审目标并统一原生命令的执行结果
 */
import {homedir} from "node:os";
import {join} from "node:path";

export const AGENT_NAMES = ["codex", "claude", "agy"] as const;
export type AgentName = typeof AGENT_NAMES[number];
export const DEFAULT_EXTERNAL_AGENT = {claude: "codex", agy: "codex", codex: "claude"} as const;
export const AGENT_CHECK_EXIT = {AVAILABLE: 0, NOT_INSTALLED: 1, AUTH_FAILED: 2, PROBE_ERROR: 4} as const;
export const AGENT_RUN_STATUS = {
    OK: "ok", AUTH_FAILED: "auth_failed", TIMEOUT: "timeout", NO_CONTENT: "no_content",
    FAILED: "failed", UNAVAILABLE: "unavailable",
} as const;

export interface AgentCheck {
    available: boolean;
    exitCode: number;
    reason?: string;
    version?: string;
    model_status?: "MODEL_OK" | "MODEL_UNUSABLE" | "MODEL_PROBE_INCONCLUSIVE";
}

export interface AgentRequest {
    repoRoot: string;
    prompt: string;
    effort?: string;
    model?: string;
    timeoutMs?: number;
}

export interface AgentTokens {
    input_tokens: number;
    output_tokens: number;
    cached_input_tokens?: number;
    reasoning_output_tokens?: number;
}

interface AgentOutput {
    agent_text: string;
    session_id: string | null;
    tokens: AgentTokens | null;
    trace?: string;
    malformed_lines?: number;
    completed: boolean;
    terminal_failed: boolean;
    error_reason?: string | null;
    auth_reason?: string | null;
}

export interface AgentDriver {
    probe(): AgentCheck;
    run(request: AgentRequest): AgentResult;
    resume(sessionId: string, request: AgentRequest): AgentResult;
}

/**
 * 校验宿主和外审目标并排除自审
 * @param host 当前宿主
 * @param override 外审配置
 */
export function resolveExternalAgent(host: string, override?: string): AgentName {
    const current = AGENT_NAMES.find((name) => name === host);
    if (!current) {
        throw new Error(`Unknown host: ${host}`);
    }
    if (override === undefined) {
        return DEFAULT_EXTERNAL_AGENT[current];
    }
    const target = AGENT_NAMES.find((name) => name === override && name !== host);
    if (!target) {
        throw new Error(`Invalid external agent for ${host}: ${override}`);
    }
    return target;
}

/**
 * 在原有搜索路径前补齐用户安装目录
 * @param env 子进程环境
 * @param platform 目标平台
 */
export function runtimeBinEnv(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
    const home = env.HOME || env.USERPROFILE || homedir();
    const separator = platform === "win32" ? ";" : ":";
    const paths = [join(home, ".local", "bin"), join(home, ".codex", "bin"), ...(env.PATH ?? "").split(separator)];
    return {...env, PATH: [...new Set(paths.filter(Boolean))].join(separator)};
}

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
export function authFailureReason(text: string): string | null {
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
 * 将文本限制在指定长度并标记截断
 * @param text 原始文本
 * @param cap 最大字符数
 * @returns 原文或截断后的文本
 */
export function capText(text: string, cap: number): string {
    if (text.length > cap) {
        return `${text.slice(0, cap)}…[truncated]`;
    }
    return text;
}

/**
 * 限时运行命令并保留进程退出信息
 * @param argv 命令及参数
 * @param request 工作目录、输入和时限
 * @param env 子进程环境
 */
export function spawnWithTimeout(argv: string[], request: AgentRequest, env = runtimeBinEnv()) {
    const timeout = request.timeoutMs ?? 300_000;
    const start = performance.now();
    try {
        const result = Bun.spawnSync(argv, {
            cwd: request.repoRoot, env, stdin: Buffer.from(request.prompt), stdout: "pipe", stderr: "pipe",
            timeout, killSignal: "SIGKILL",
        });
        return {
            exitCode: result.exitCode ?? -1, signal: result.signalCode,
            stdout: result.stdout.toString(), stderr: result.stderr.toString(),
            timedOut: result.signalCode === "SIGKILL" && performance.now() - start >= timeout,
        };
    } catch (error) {
        return {exitCode: -1, stdout: "", stderr: `spawn failed: ${(error as Error).message}`, timedOut: false, unavailable: true};
    }
}

/**
 * 查询命令行版本并核实登录状态
 * @param name 原生命令
 * @param env 探测环境
 * @param auth 登录检查命令，密钥已就绪时省略
 */
export function probeCli(name: AgentName, env: NodeJS.ProcessEnv, auth?: string[]): AgentCheck {
    if (!Bun.which(name, {PATH: env.PATH})) {
        return {available: false, exitCode: AGENT_CHECK_EXIT.NOT_INSTALLED, reason: `${name} CLI not found on PATH`};
    }
    const options = {repoRoot: process.cwd(), prompt: "", timeoutMs: 30_000};
    const info = spawnWithTimeout([name, "--version"], options, env);
    const version = info.stdout.match(/\d+\.\d+\.\d+/)?.[0];
    if (auth) {
        const check = spawnWithTimeout([name, ...auth], options, env);
        if (check.timedOut || check.unavailable) {
            return {available: false, exitCode: AGENT_CHECK_EXIT.PROBE_ERROR, reason: check.stderr || `${name} probe timed out`, version};
        }
        if (check.exitCode !== 0) {
            return {available: false, exitCode: AGENT_CHECK_EXIT.AUTH_FAILED, reason: `${name} login required`, version};
        }
        if (name === "claude") {
            try {
                if (JSON.parse(check.stdout).loggedIn !== true) {
                    return {available: false, exitCode: AGENT_CHECK_EXIT.AUTH_FAILED, reason: "Claude login required", version};
                }
            } catch {
                return {available: false, exitCode: AGENT_CHECK_EXIT.PROBE_ERROR, reason: "Invalid Claude auth status", version};
            }
        }
    }
    return {available: true, exitCode: AGENT_CHECK_EXIT.AVAILABLE, version};
}

/**
 * 统一判定退出状态、终态、正文和续接会话
 * @param child 子进程执行结果
 * @param output 原生输出解析结果
 * @param sessionId 要求续接的会话
 */
export function agentResult(child: ReturnType<typeof spawnWithTimeout>, output: AgentOutput, sessionId?: string) {
    const {exitCode, stderr} = child;
    const failed = exitCode !== 0 || output.terminal_failed || !output.completed;
    const auth = failed && (output.auth_reason === undefined
        ? authFailureReason(output.error_reason ?? "") || authFailureReason(stderr) : output.auth_reason);
    const wrongSession = sessionId !== undefined && output.session_id !== sessionId;
    let status: typeof AGENT_RUN_STATUS[keyof typeof AGENT_RUN_STATUS];
    if (child.unavailable) {
        status = AGENT_RUN_STATUS.UNAVAILABLE;
    } else if (child.timedOut) {
        status = AGENT_RUN_STATUS.TIMEOUT;
    } else if (auth) {
        status = AGENT_RUN_STATUS.AUTH_FAILED;
    } else if (exitCode !== 0 || output.terminal_failed || (output.completed && wrongSession)) {
        status = AGENT_RUN_STATUS.FAILED;
    } else if (!output.agent_text.trim()) {
        status = AGENT_RUN_STATUS.NO_CONTENT;
    } else if (!output.completed) {
        status = AGENT_RUN_STATUS.FAILED;
    } else {
        status = AGENT_RUN_STATUS.OK;
    }
    const stderr_tail = stderr.trim().slice(-500) || null;
    let reason: string = status;
    if (child.timedOut) {
        reason = "timeout";
    } else if (auth) {
        reason = auth;
    } else if (failed) {
        reason = output.error_reason || stderr_tail || "incomplete response";
    }
    if (child.signal && !child.timedOut) {
        reason = `${child.signal} (not a timeout): ${reason}`;
    }
    if (wrongSession) {
        reason = failed ? `${reason}; resume session ID not verified` : "resume session ID not verified";
    }
    return {status, agent_text: output.agent_text, trace: output.trace ?? "", tokens: output.tokens,
        session_id: output.session_id, stderr_tail, malformed_lines: output.malformed_lines ?? 0,
        auth_failed: status === AGENT_RUN_STATUS.AUTH_FAILED, exit_code: exitCode, reason};
}

type AgentResult = ReturnType<typeof agentResult>;

/**
 * 解析完整且有限的令牌用量
 * @param raw 原始用量值
 * @returns 实际返回的用量，必需字段缺失或数值无效时返回 null
 */
export function parseUsage(raw: unknown): AgentTokens | null {
    if (!raw || typeof raw !== "object") {
        return null;
    }
    const usage = raw as Record<string, unknown>;
    const required = ["input_tokens", "output_tokens"];
    const optional = ["cached_input_tokens", "reasoning_output_tokens"];
    const keys = [...required, ...optional.filter((key) => usage[key] !== undefined)];
    if (keys.some((key) => typeof usage[key] !== "number" || !Number.isFinite(usage[key]) || (usage[key] as number) < 0)) {
        return null;
    }
    return Object.fromEntries(keys.map((key) => [key, usage[key]])) as unknown as AgentTokens;
}

/**
 * 解析单份原生 JSON 回执并统一令牌字段
 * @param name 回执所属命令
 * @param child 原生命令的执行结果
 * @param sessionId 要求续接的会话
 */
export function jsonAgentResult(name: "claude" | "agy", child: ReturnType<typeof spawnWithTimeout>, sessionId?: string) {
    let data;
    try {
        data = JSON.parse(child.stdout);
    } catch {
        return agentResult(child, {completed: false, terminal_failed: true, agent_text: "", tokens: null,
            session_id: null, malformed_lines: child.stdout.trim() ? 1 : 0, error_reason: child.stdout.trim() || null}, sessionId);
    }
    const claude = name === "claude";
    const text = claude ? data?.result : data?.response;
    const returnedSessionId = claude ? data?.session_id : data?.conversation_id;
    const ok = claude ? data?.type === "result" && data.subtype === "success" && data.is_error !== true : data?.status === "SUCCESS";
    const usage = data?.usage;
    const tokens = parseUsage({
        input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens,
        cached_input_tokens: claude ? usage?.cache_read_input_tokens : usage?.cache_read_tokens,
        reasoning_output_tokens: usage?.thinking_tokens,
    });
    return agentResult(child, {
        completed: ok, terminal_failed: !ok, session_id: typeof returnedSessionId === "string" ? returnedSessionId : null,
        agent_text: ok && typeof text === "string" ? text : "",
        error_reason: ok ? null : String(data?.error || text || `${name} failed`),
        tokens,
    }, sessionId);
}
