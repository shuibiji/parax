/**
 * @fileoverview 探测、调用并解析本地 Codex 命令行工具
 */

import {execFileSync} from "node:child_process";
import {existsSync, readFileSync, realpathSync, statSync} from "node:fs";
import {isAbsolute, resolve, sep} from "node:path";

import {getConfigValue} from "./parax-config.ts";
import {projectDir, slugify} from "./parax-slug.ts";
import {writeJson} from "../lib/jsonl-store.ts";

// Codex 环境探测的统一结果
interface CheckResult {
    available: boolean;
    exitCode: number;
    reason?: string;
    version?: string;
}

// Codex 探测结果对应的退出码
const CHECK_RESULT = {
    AVAILABLE: 0,
    NOT_INSTALLED: 1,
    AUTH_FAILED: 2,
    VERSION_KNOWN_BAD: 3,
} as const;

// 已知会在标准输入模式下卡死的 Codex 版本
const KNOWN_BAD_VERSIONS: string[] = ["0.120.0", "0.120.1", "0.120.2"];

// Codex 接受的推理深度档位，也是技能散文校验的运行时契约
export const REASONING_EFFORTS: readonly string[] = [
    "none",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
];
// 默认推理深度
const DEFAULT_REASONING_EFFORT = "medium";

// Codex 调用可能返回的状态。
export const CODEX_RUN_STATUS = {
    OK: "ok",
    AUTH_FAILED: "auth_failed",
    TIMEOUT: "timeout",
    NO_CONTENT: "no_content",
    FAILED: "failed",
    UNAVAILABLE: "unavailable",
    VERSION_BAD: "version_bad",
} as const;
// Codex 调用状态的联合类型。
export type CodexRunStatus = (typeof CODEX_RUN_STATUS)[keyof typeof CODEX_RUN_STATUS];

// Codex 单次运行的令牌用量
interface CodexTokenUsage {
    input_tokens: number;
    cached_input_tokens: number;
    output_tokens: number;
    reasoning_output_tokens: number;
}

// Codex 事件流的标准化分析结果
interface CodexOutputAnalysis {
    has_content: boolean;
    assistant_messages: number;
    malformed_lines: number;
    agent_text: string;
    // 仅保留回复文本和执行命令，不收录可能含敏感值的命令输出
    trace: string;
    tokens: CodexTokenUsage | null;
    // 可用于恢复上下文的会话标识
    session_id: string | null;
    // 优先取事件流错误，缺失时再由调用方查看错误输出尾部
    error_reason: string | null;
    has_p1: boolean;
    has_recommendation: boolean;
    has_because: boolean;
    recommendation_valid: boolean;
    auth_failed: boolean;
    stderr: string | null;
    exitCode: number;
}

// 过程记录的总字符上限
const TRACE_TOTAL_CAP = 20000;
// 错误输出尾部的保留字符数
const STDERR_TAIL_CAP = 500;

// 明确认定认证失败的文本标记
const AUTH_STRONG_MARKERS = [
    "401 unauthorized",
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
 * 从错误文本中识别认证失败
 * @param stderr 错误文本
 * @returns 是否存在可信的认证失败信号
 */
function detectAuthFailure(stderr: string): boolean {
    const clean = stderr.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").toLowerCase();
    if (AUTH_STRONG_MARKERS.some((marker) => clean.includes(marker))) {
        return true;
    }
    const hasWeak = AUTH_WEAK_MARKERS.some((marker) => clean.includes(marker));
    const hasContext = AUTH_CONTEXT.some((marker) => clean.includes(marker));
    return hasWeak && hasContext;
}

/**
 * 探测 Codex 可执行文件是否存在
 * @param whichFn 可替换的路径查询函数
 * @returns 可执行文件探测结果
 */
function probeCodexBinary(
    whichFn: (name: string) => string | null = (name) => Bun.which(name),
): CheckResult {
    const path = whichFn("codex");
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
 * @param env 环境变量映射
 * @returns 非空密钥，未配置时返回 null
 */
function preferredCodexApiKey(
    env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
): string | null {
    const codexApiKey = (env["CODEX_API_KEY"] ?? "").trim();
    if (codexApiKey) {
        return codexApiKey;
    }
    const openAiApiKey = (env["OPENAI_API_KEY"] ?? "").trim();
    return openAiApiKey || null;
}

/**
 * 构建传给 Codex 子进程的认证环境
 * @param env 原始环境变量映射
 * @returns 仅保留首选密钥的环境变量映射
 */
function codexChildEnv(
    env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
): Record<string, string | undefined> {
    const childEnv = {...env};
    delete childEnv["CODEX_API_KEY"];
    delete childEnv["OPENAI_API_KEY"];
    const apiKey = preferredCodexApiKey(env);
    if (apiKey) {
        childEnv["CODEX_API_KEY"] = apiKey;
    }
    return childEnv;
}

/**
 * 探测 Codex 是否具备可用认证来源
 * @param env 环境变量映射
 * @param authFileCheck 登录凭证存在性检查
 * @returns 认证探测结果
 */
function probeCodexAuth(
    env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
    // Codex 默认从 CODEX_HOME 读取登录信息，未配置时退回用户主目录
    authFileCheck: () => boolean = () => {
        const codexHome = process.env["CODEX_HOME"]?.trim()
            || `${process.env.HOME ?? "/root"}/.codex`;
        return existsSync(`${codexHome}/auth.json`);
    },
): CheckResult {
    // 仅含空白的密钥视为未配置
    if (preferredCodexApiKey(env)) {
        return {
            available: true,
            exitCode: CHECK_RESULT.AVAILABLE,
            reason: "auth via API key (stable — no re-login across restarts)",
        };
    }
    if (authFileCheck()) {
        // 凭证是否仍有效只能由真实 Codex 调用确认
        return {
            available: true,
            exitCode: CHECK_RESULT.AVAILABLE,
            reason: "auth via login token (present, not live-verified — a dead token surfaces only at run time)",
        };
    }
    return {
        available: false,
        exitCode: CHECK_RESULT.AUTH_FAILED,
        reason: "no auth: run `codex login`, or set OPENAI_API_KEY / CODEX_API_KEY (no re-login)",
    };
}

/**
 * 探测 Codex 版本并拦截已知不可用版本
 * @param versionFn 可替换的版本查询函数
 * @param badVersions 已知不可用版本列表
 * @returns 版本探测结果
 */
function probeCodexVersion(
    versionFn: () => string | null = () => {
        try {
            const result = Bun.spawnSync(["codex", "--version"], {
                stdout: "pipe",
                stderr: "pipe",
            });
            if (result.exitCode !== 0) {
                return null;
            }
            return result.stdout.toString().trim();
        } catch {
            return null;
        }
    },
    badVersions: readonly string[] = KNOWN_BAD_VERSIONS,
): CheckResult {
    const raw = versionFn();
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
    if (badVersions.includes(version)) {
        return {
            available: true,
            exitCode: CHECK_RESULT.VERSION_KNOWN_BAD,
            reason: `known-bad version ${version} (stdin deadlock)`,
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
 * 解析 Codex 的逐行事件输出和错误输出
 * @param stdout 标准输出内容
 * @param stderrContent 错误输出内容
 * @returns 标准化的输出分析
 */
function analyzeCodexStreams(stdout: string, stderrContent: string): CodexOutputAnalysis {
    const lines = stdout.split("\n").filter((line) => line.trim() !== "");
    let assistant_messages = 0;
    let malformed_lines = 0;
    const contents: string[] = [];
    const traceParts: string[] = [];
    let tokens: CodexTokenUsage | null = null;
    let session_id: string | null = null;
    let error_reason: string | null = null;

    for (const line of lines) {
        let event: Record<string, unknown>;
        try {
            event = JSON.parse(line);
        } catch {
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
            tokens = parseUsage(event["usage"]);
            continue;
        }
        if (event["type"] === "error" || event["type"] === "turn.failed") {
            // 错误消息可能位于事件顶层或嵌套的错误记录中
            const nested = (event["error"] as Record<string, unknown> | undefined)?.["message"];
            let message: string | null = null;
            if (typeof event["message"] === "string") {
                message = event["message"];
            } else if (typeof nested === "string") {
                message = nested;
            }
            if (message && !error_reason) {
                error_reason = message;
            }
            continue;
        }
        if (event["type"] !== "item.completed") {
            // codex 每做一件事会发两条消息:开始一条、做完一条。这里只认"做完"那条;
            // 两条都收的话,过程记录里每条命令会重复出现两遍。
            continue;
        }
        const item = event["item"] as Record<string, unknown> | undefined;
        if (!item) {
            continue;
        }
        if (item["type"] === "agent_message") {
            const text = item["text"];
            if (typeof text === "string" && text.length > 0) {
                assistant_messages++;
                contents.push(text);
                traceParts.push(text);
            }
            continue;
        }
        if (item["type"] === "command_execution") {
            // 只记 codex 跑了哪条命令,不记这条命令打印出来的内容。原因:审查一段不怀好意的代码改动时,
            // codex 可能被骗去读 .env、密钥这类敏感文件,那些内容会出现在命令输出里;把输出一并带回去,
            // 等于把密钥送进调用它的 AI 和你的终端。只留命令本身,已经够看清 codex 做了什么。
            const command = item["command"];
            if (typeof command === "string" && command.length > 0) {
                traceParts.push(`[codex ran] ${command}`);
            }
            continue;
        }
        // 其它类型的消息一律跳过:codex 以后升级可能多出新的消息种类,这样解析也不会报错。
        // 怀疑它的输出格式变了,就按 test/fixtures/README.md 重新抓一份真实样本来对比。
    }

    const has_content = assistant_messages > 0;
    const agent_text = contents.join("\n");
    const trace = capText(traceParts.join("\n\n"), TRACE_TOTAL_CAP);
    // 这里判断 codex 有没有报出严重问题(它用 [P1] 标记严重问题)。宁可多报(你扫一眼原文就能自己否掉),
    // 也绝不能漏报(把真严重问题静默放过),所以刻意从宽:
    // ① 不去掉代码块的包裹——万一整段回复被一对代码块围栏(三个反引号)整个包住,去掉反而全看不见;
    // ② 不要求 [P1] 出现在固定位置——它可能写成"先说事、末尾才标"(- foo [P1]);
    // ③ 只精准删掉"no [P1]"(意思是"没有严重问题")这个词组本身,不连带删整行、也不跨行删,
    //    否则同一行或下一行里真正的 [P1] 会被误伤。
    // 删掉"没有严重问题"这种说法后,原文里但凡还出现 [P1],就判定有严重问题。
    const textForGate = agent_text.replace(/\bno[ \t]+\[P1\]/gi, "");
    const has_p1 = /\[P1\]/.test(textForGate);

    let has_recommendation = false;
    let has_because = false;
    for (const content of contents) {
        for (const line of content.split("\n")) {
            if (/^Recommendation:/.test(line)) {
                has_recommendation = true;
                if (/because/.test(line)) {
                    has_because = true;
                }
            }
        }
    }
    const recommendation_valid = has_recommendation && has_because;
    // 认证失败要从两个地方找:登录凭证续期失败,错误走"报错通道";而 API 密钥被服务端拒(401),
    // 错误却夹在正常输出里、报错通道是空的。所以两处都扫——只看报错通道,用密钥的用户永远查不出来。
    const auth_failed = detectAuthFailure(stderrContent) || detectAuthFailure(error_reason ?? "");
    const stderr: string | null = stderrContent.trim() ? stderrContent.trim() : null;

    let exitCode: number;
    if (!has_content) {
        exitCode = 2;
    } else if (!recommendation_valid) {
        exitCode = 1;
    } else {
        exitCode = 0;
    }

    return {
        has_content,
        assistant_messages,
        malformed_lines,
        agent_text,
        trace,
        tokens,
        session_id,
        error_reason,
        has_p1,
        has_recommendation,
        has_because,
        recommendation_valid,
        auth_failed,
        stderr,
        exitCode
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
    const markers: string[] = [];
    let malformedLines = 0;
    for (const line of stdout.split("\n")) {
        if (line.trim() === "") {
            continue;
        }
        let event: Record<string, unknown>;
        try {
            event = JSON.parse(line) as Record<string, unknown>;
        } catch {
            malformedLines += 1;
            continue;
        }
        if (event["type"] !== "item.completed") {
            continue;
        }
        const item = event["item"] as Record<string, unknown> | undefined;
        if (item?.["type"] !== "agent_message" || typeof item["text"] !== "string") {
            continue;
        }
        for (const messageLine of item["text"].split("\n")) {
            const match = /^PARAX_IMAGE_SAVED=(.+)$/.exec(messageLine.trim());
            if (match?.[1]) {
                markers.push(match[1]);
            }
        }
    }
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
    let root: string;
    let imagePath: string;
    try {
        root = realpathSync(resolve(outputDir));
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
    return {imagePath, malformedLines};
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
 * @returns 四项用量，字段缺失或无效时返回 null
 */
function parseUsage(raw: unknown): CodexTokenUsage | null {
    if (!raw || typeof raw !== "object") {
        return null;
    }
    const usage = raw as Record<string, unknown>;
    const keys = [
        "input_tokens",
        "cached_input_tokens",
        "output_tokens",
        "reasoning_output_tokens",
    ] as const;
    if (keys.some((key) => typeof usage[key] !== "number" || !Number.isFinite(usage[key]))) {
        return null;
    }
    return {
        input_tokens: usage.input_tokens as number,
        cached_input_tokens: usage.cached_input_tokens as number,
        output_tokens: usage.output_tokens as number,
        reasoning_output_tokens: usage.reasoning_output_tokens as number,
    };
}

/**
 * 执行只读 Git 命令并返回修剪后的输出
 * @param args Git 参数
 * @param cwd 可选工作目录
 * @returns 标准输出，命令失败时返回空串
 */
function git(args: string[], cwd?: string): string {
    try {
        return execFileSync("git", args, {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            ...(cwd ? {cwd} : {}),
        }).trim();
    } catch {
        return "";
    }
}

/**
 * 执行 Codex 并把标准化结果写到标准输出
 * @param codexArgv 拼好的完整 codex 命令(run 和 resume 的差异部分由调用处拼好)
 * @param mode 这次调用的用途标签(review / challenge / consult),原样回填进结果,供调用处区分
 * @param prompt 要问 codex 的内容,从标准输入喂给它
 * @param repoRoot 仓库根目录,用来算出对话存档该写到哪
 * @param cwd codex 运行时所在的目录;resume 子命令不认"-C 指定仓库"这个参数,只能靠这个目录定位仓库(不传则不指定)
 * @returns 退出码:成功 0,其余 1
 */
function execCodexToStdout(
    codexArgv: string[],
    mode: string,
    prompt: string,
    repoRoot: string,
    cwd?: string,
): number {
    // 认证方式决定失败后的恢复提示
    const hasApiKey = preferredCodexApiKey() !== null;

    const probe = probeCodex();
    if (!probe.available || probe.exitCode === CHECK_RESULT.VERSION_KNOWN_BAD) {
        let status: CodexRunStatus;
        if (probe.exitCode === CHECK_RESULT.AUTH_FAILED) {
            status = CODEX_RUN_STATUS.AUTH_FAILED;
        } else if (probe.exitCode === CHECK_RESULT.VERSION_KNOWN_BAD) {
            status = CODEX_RUN_STATUS.VERSION_BAD;
        } else {
            status = CODEX_RUN_STATUS.UNAVAILABLE;
        }
        process.stdout.write(
            JSON.stringify({
                status,
                mode,
                agent_text: "",
                recommendation_valid: false,
                auth_failed: status === CODEX_RUN_STATUS.AUTH_FAILED,
                reason: probe.reason ?? CODEX_RUN_STATUS.UNAVAILABLE,
            }),
        );
        return 1;
    }

    const TIMEOUT_MS = Number(process.env["CODEX_TIMEOUT_MS"]) || 300_000;
    let stdout = "";
    let stderrOut = "";
    let exitCode = -1;
    let signalCode: string | null = null;
    const startedAt = Date.now();

    try {
        // 超时后必须用 SIGKILL 这个"强制结束"信号:温和些的默认信号(SIGTERM)能被 codex 忽略,
        // 一旦它卡死,就会把你的整个会话永远吊在那里(test/fixtures/timeout-repro.ts 能复现这个坑);
        // SIGKILL 没法被忽略,时间一到必被结束。被这样结束后,退出码会是空的(下面用 ?? -1 归成负数)、
        // 并带上 "SIGKILL" 这个结束信号——后面判断是不是超时就靠这两点。
        const result = Bun.spawnSync(codexArgv, {
            stdin: Buffer.from(prompt),
            stdout: "pipe",
            stderr: "pipe",
            timeout: TIMEOUT_MS,
            killSignal: "SIGKILL",
            env: codexChildEnv(),
            ...(cwd ? {cwd} : {}),
        });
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

    // 报错信息的尾巴始终一起带回去:超时或失败时,调用它的 AI 有原文可看,不用瞎猜。
    const stderr_tail = stderrOut.trim() ? stderrOut.trim().slice(-STDERR_TAIL_CAP) : null;

    if (exitCode < 0 && signalCode) {
        // 进程被信号结束分两种:真跑满了时限,那是超时;还没到时限就死了,那是被系统强杀或自己崩了
        //(比如内存爆了、程序崩溃)。把"崩了"谎报成"超时",会误导调用方傻等着加时重试,所以如实说死因。
        const elapsedMs = Date.now() - startedAt;
        const timedOut = elapsedMs >= TIMEOUT_MS;
        let status: CodexRunStatus;
        let reason: string;
        if (timedOut) {
            status = CODEX_RUN_STATUS.TIMEOUT;
            reason = `codex exec exceeded ${TIMEOUT_MS}ms (killed by ${signalCode})`;
        } else {
            status = CODEX_RUN_STATUS.FAILED;
            reason = [
                `codex killed by ${signalCode} after ${elapsedMs}ms,`,
                `before the ${TIMEOUT_MS}ms budget — external kill or crash, not a timeout`,
            ].join(" ");
        }
        process.stdout.write(
            JSON.stringify({
                status,
                mode,
                agent_text: "",
                recommendation_valid: false,
                stderr_tail,
                reason,
            }),
        );
        return 1;
    }

    const analysis = analyzeCodexStreams(stdout, stderrOut);
    let status: CodexRunStatus;
    // 认证失败只在本轮没有成功时定性
    if (analysis.auth_failed && (exitCode !== 0 || !analysis.has_content)) {
        status = CODEX_RUN_STATUS.AUTH_FAILED;
    } else if (exitCode !== 0) {
        status = CODEX_RUN_STATUS.FAILED;
    } else if (!analysis.has_content) {
        status = CODEX_RUN_STATUS.NO_CONTENT;
    } else {
        status = CODEX_RUN_STATUS.OK;
    }

    // 失败原因按状态分别取:认证失败给对应的补救提示;普通失败优先用 codex 输出里那条错误原文
    //(codex 调 API 出错时报错通道是空的、原因只在输出里;要是连这条也没有,就退回去看报错通道的尾巴);
    //"有回应但没解析出内容"时带上诊断——出现读不懂的行,说明 codex 输出格式可能变了,调用方一看原因
    // 就能分清是"它没答"还是"它答了但我们没认出来";其余状态,名字本身已说明问题。
    let reason: string;
    if (status === CODEX_RUN_STATUS.AUTH_FAILED) {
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
    } else if (status === CODEX_RUN_STATUS.FAILED) {
        reason = analysis.error_reason ?? "failed (no error event in output; see stderr_tail)";
    } else if (status === CODEX_RUN_STATUS.NO_CONTENT) {
        if (analysis.error_reason) {
            reason = analysis.error_reason;
        } else if (analysis.malformed_lines > 0) {
            reason = [
                `no_content (${analysis.malformed_lines} unparseable output lines —`,
                "codex JSON output format may have drifted;",
                "recapture per test/fixtures/README.md)",
            ].join(" ");
        } else {
            reason = CODEX_RUN_STATUS.NO_CONTENT;
        }
    } else {
        reason = status;
    }

    // 存对话是"要明确打开才生效"(设 CODEX_SAVE_SESSION=1)。流水线里的自动调用,和你手动延续的
    // 对话,走的是同一个入口;默认一律不存,否则流水线每跑一次,就会把你正接着聊的那次对话记录覆盖掉。
    let session_saved = false;
    if (
        process.env["CODEX_SAVE_SESSION"] === "1"
        && status === CODEX_RUN_STATUS.OK
        && analysis.session_id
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
            recommendation_valid: analysis.recommendation_valid,
            has_p1: analysis.has_p1,
            // 这个标记跟最终判定走:哪怕成功那轮的报错信息里偶然带了认证字样,也不让"成功"和"认证失败"自相矛盾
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
 * @param outputDir 允许写入的输出目录
 * @param repoRoot 仓库根目录
 * @returns 成功时为零，否则为一
 */
function execCodexImagegenToStdout(prompt: string, outputDir: string, repoRoot: string): number {
    const probe = probeCodex();
    if (!probe.available || probe.exitCode === CHECK_RESULT.VERSION_KNOWN_BAD) {
        let status: CodexRunStatus;
        if (probe.exitCode === CHECK_RESULT.AUTH_FAILED) {
            status = CODEX_RUN_STATUS.AUTH_FAILED;
        } else if (probe.exitCode === CHECK_RESULT.VERSION_KNOWN_BAD) {
            status = CODEX_RUN_STATUS.VERSION_BAD;
        } else {
            status = CODEX_RUN_STATUS.UNAVAILABLE;
        }
        process.stdout.write(JSON.stringify({
            status,
            image_path: null,
            reason: probe.reason ?? "Codex imagegen unavailable",
        }));
        return 1;
    }
    let resolvedOutput: string;
    try {
        resolvedOutput = realpathSync(resolve(outputDir));
        if (!statSync(resolvedOutput).isDirectory()) {
            throw new Error("not a directory");
        }
    } catch {
        process.stdout.write(JSON.stringify({
            status: CODEX_RUN_STATUS.FAILED,
            image_path: null,
            reason: "imagegen output directory does not exist",
        }));
        return 1;
    }
    const wrappedPrompt = [
        "Use the current Codex host's built-in $imagegen skill for this request.",
        `Save exactly one final image inside this output directory: ${resolvedOutput}`,
        "Do not save the final image anywhere else and do not choose an existing file.",
        `Your final completed response must contain exactly one line in this form: PARAX_IMAGE_SAVED=<absolute-path-inside-${resolvedOutput}>`,
        "Do not emit that marker until the image file exists.",
        "",
        "Image brief:",
        prompt,
    ].join("\n");
    const timeoutMs = Number(process.env["CODEX_TIMEOUT_MS"]) || 300_000;
    let result: ReturnType<typeof Bun.spawnSync>;
    try {
        result = Bun.spawnSync([
            "codex", "exec", "-", "-C", repoRoot,
            "-s", "workspace-write", "--add-dir", resolvedOutput, "--json",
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
    const stdout = result.stdout?.toString() ?? "";
    const stderr = result.stderr?.toString().trim().slice(-STDERR_TAIL_CAP) || null;
    if ((result.exitCode ?? -1) !== 0) {
        process.stdout.write(JSON.stringify({
            status: CODEX_RUN_STATUS.FAILED,
            image_path: null,
            reason: "Codex imagegen process failed",
            stderr_tail: stderr,
            exit_code: result.exitCode ?? -1,
        }));
        return 1;
    }
    try {
        const parsed = parseCodexImagegenOutput(stdout, resolvedOutput);
        process.stdout.write(JSON.stringify({
            status: CODEX_RUN_STATUS.OK,
            image_path: parsed.imagePath,
            malformed_lines: parsed.malformedLines,
            exit_code: result.exitCode ?? 0,
        }));
        return 0;
    } catch (error) {
        process.stdout.write(JSON.stringify({
            status: CODEX_RUN_STATUS.FAILED,
            image_path: null,
            reason: (error as Error).message,
            malformed_lines: stdout.split("\n").filter((line) => {
                if (!line.trim()) {
                    return false;
                }
                try {
                    JSON.parse(line);
                    return false;
                } catch {
                    return true;
                }
            }).length,
            exit_code: result.exitCode ?? 0,
        }));
        return 1;
    }
}

/**
 * 保存可恢复的 Codex 会话标识
 * @param repoRoot 仓库根目录
 * @param sessionId 会话标识
 * @returns 是否保存成功
 */
function saveSession(repoRoot: string, sessionId: string): boolean {
    try {
        const branch = git(["branch", "--show-current"], repoRoot) || "unknown";
        writeJson(sessionFilePath(repoRoot), {
            session_id: sessionId,
            branch,
            saved_at: new Date().toISOString(),
        });
        return true;
    } catch {
        return false;
    }
}

/**
 * 计算仓库对应的 Codex 会话存档路径
 * @param repoRoot 仓库根目录
 * @returns 会话存档路径
 */
function sessionFilePath(repoRoot: string): string {
    const remote = git(["remote", "get-url", "origin"], repoRoot);
    const slug = slugify(remote || repoRoot);
    return `${projectDir(slug)}/codex-session.json`;
}

/**
 * 判断付费 Codex 评审是否被总开关禁用
 * @returns 是否应阻止评审调用
 */
function codexReviewsBlocked(): boolean {
    return getConfigValue("codex_reviews") === "disabled" && process.env["PARAX_CODEX_EXPLICIT"] !== "1";
}

// CLI 接受的子命令，也是技能散文校验的运行时契约
export const CODEX_SUBCOMMANDS = [
    "probe",
    "detect",
    "parse",
    "run",
    "resume",
    "imagegen",
] as const;
// 单个 Codex 子命令
type CodexSubcommand = (typeof CODEX_SUBCOMMANDS)[number];

// 可恢复会话标识格式
const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 各子命令规范化后的参数
type CodexArgs =
    | {cmd: "probe" | "detect"; ignoredArgs: string[]}
    | {cmd: "parse"; stderrPath: string; ignoredArgs: string[]}
    | {cmd: "run"; mode: string; effort: string; ignoredArgs: string[]}
    | {cmd: "resume"; sessionId: string; ignoredArgs: string[]}
    | {cmd: "imagegen"; outputDir: string; ignoredArgs: string[]};

// Codex 参数解析的成功或失败结果
export type CodexArgvParseResult =
    | {ok: true; value: CodexArgs}
    | {ok: false; error: string};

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
    const [rawCommand = "", ...args] = argv;
    if (!(CODEX_SUBCOMMANDS as readonly string[]).includes(rawCommand)) {
        return {
            ok: false,
            error: `unknown subcommand (${CODEX_SUBCOMMANDS.join(" | ")})`,
        };
    }
    const command = rawCommand as CodexSubcommand;
    if (command === "probe" || command === "detect") {
        return {ok: true, value: {cmd: command, ignoredArgs: args}};
    }
    if (command === "parse") {
        return {
            ok: true,
            value: {
                cmd: command,
                stderrPath: args[0] ?? "",
                ignoredArgs: args.slice(1),
            },
        };
    }
    if (command === "imagegen") {
        const outputDir = args[0] ?? "";
        const placeholderAllowed = options.allowPlaceholders && isPlaceholder(outputDir);
        if (!placeholderAllowed && !isAbsolute(outputDir)) {
            return {ok: false, error: "imagegen requires an absolute output directory"};
        }
        return {
            ok: true,
            value: {cmd: command, outputDir, ignoredArgs: args.slice(1)},
        };
    }
    if (command === "run") {
        const mode = args[0] ?? "consult";
        const effort = args[1] ?? DEFAULT_REASONING_EFFORT;
        const placeholderAllowed = options.allowPlaceholders && isPlaceholder(effort);
        if (!placeholderAllowed && !REASONING_EFFORTS.includes(effort)) {
            return {
                ok: false,
                error: `invalid reasoning effort "${effort}"; valid: ${REASONING_EFFORTS.join(" / ")}`,
            };
        }
        return {
            ok: true,
            value: {cmd: command, mode, effort, ignoredArgs: args.slice(2)},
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
    return {
        ok: true,
        value: {cmd: command, sessionId, ignoredArgs: args.slice(1)},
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
    // 总开关先于付费子命令的其余参数校验
    if ((rawCommand === "run" || rawCommand === "resume") && codexReviewsBlocked()) {
        let mode = "consult";
        if (rawCommand === "run") {
            mode = argv[1] ?? "consult";
        }
        process.stdout.write(
            JSON.stringify({
                status: CODEX_RUN_STATUS.UNAVAILABLE,
                mode,
                reason: "codex_reviews disabled — re-enable: parax-config set codex_reviews enabled (explicit /codex bypasses)",
            }),
        );
        return 1;
    }
    const parsed = parseCodexArgv(argv);
    if (!parsed.ok) {
        let mode = "consult";
        if (rawCommand === "run") {
            mode = argv[1] ?? "consult";
        }
        process.stdout.write(
            JSON.stringify({
                status: CODEX_RUN_STATUS.UNAVAILABLE,
                mode,
                reason: parsed.error,
            }),
        );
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
                const version = probeCodexVersion();
                process.stdout.write(JSON.stringify(version));
                return version.exitCode;
            } catch (error: unknown) {
                const message = error instanceof Error ? error.message : String(error);
                process.stdout.write(
                    JSON.stringify({
                        available: false,
                        exitCode: CHECK_RESULT.NOT_INSTALLED,
                        reason: `probe error: ${message}`,
                    }),
                );
                return CHECK_RESULT.NOT_INSTALLED;
            }
        }
        // 手动探测主分支的开发调试入口
        case "detect": {
            const originHead = git(["symbolic-ref", "refs/remotes/origin/HEAD"]);
            let baseBranch = originHead.match(/([^/]+)$/)?.[1] ?? "";
            if (!baseBranch) {
                for (const candidate of ["main", "master"]) {
                    if (git(["rev-parse", "--verify", candidate])) {
                        baseBranch = candidate;
                        break;
                    }
                }
            }
            if (!baseBranch) {
                baseBranch = "main";
            }
            const diff = git(["diff", `origin/${baseBranch}`, "--stat"])
                || git(["diff", baseBranch, "--stat"]);
            const diffExists = diff.trim().length > 0;
            process.stdout.write(
                JSON.stringify({
                    diff_exists: diffExists,
                    suggested_mode: diffExists ? "review" : "ask",
                }),
            );
            return 0;
        }
        case "parse": {
            const stdin = readFileSync(0, "utf8");
            let stderr = "";
            try {
                stderr = readFileSync(args.stderrPath, "utf8");
            } catch {
                // 缺少可读错误文件时继续分析标准输出
            }
            const analysis = analyzeCodexStreams(stdin, stderr);
            process.stdout.write(JSON.stringify(analysis));
            return analysis.exitCode;
        }
        case "imagegen": {
            const prompt = readFileSync(0, "utf8");
            const repoRoot = process.env["REPO_ROOT"] ?? process.cwd();
            return execCodexImagegenToStdout(prompt, args.outputDir, repoRoot);
        }
        case "run": {
            const prompt = readFileSync(0, "utf8");
            const repoRoot = process.env["REPO_ROOT"] ?? process.cwd();
            // 每次只读评审都显式启用联网检索并输出结构化事件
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
                    "tools.web_search=true",
                    "--json",
                ],
                args.mode,
                prompt,
                repoRoot,
            );
        }
        case "resume": {
            const prompt = readFileSync(0, "utf8");
            const repoRoot = process.env["REPO_ROOT"] ?? process.cwd();
            // 恢复模式从标准输入接收提示并通过工作目录定位仓库
            // 沙箱和联网能力仍逐次显式声明，不依赖旧会话配置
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
                    "tools.web_search=true",
                    "--json",
                ],
                "consult",
                prompt,
                repoRoot,
                repoRoot,
            );
        }
    }
}

/**
 * 运行命令行入口并退出进程
 * @returns 无返回值
 */
function main(): void {
    process.exit(dispatch(process.argv.slice(2)));
}

if (import.meta.main) {
    main();
}
