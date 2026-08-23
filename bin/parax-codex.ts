/**
 * @fileoverview 调用 codex 命令行工具的中间层。所有对 codex 的调用都从这里走,统一负责:
 * 查它装没装/认证好没好、解析它的输出、启动它并处理卡死、以及恢复上一次对话。
 * 用法: bun parax-codex.ts <probe|detect|parse|run|resume|imagegen> [参数...]
 */
import {existsSync, readFileSync, realpathSync, statSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {isAbsolute, resolve, sep} from "node:path";
import {slugify, projectDir} from "./parax-slug.ts";
import {getConfigValue} from "./parax-config.ts";
import {writeJson} from "../lib/jsonl-store.ts";

/* ---- 类型 + 常量 ---- */

interface CheckResult {
    available: boolean;
    exitCode: number;
    reason?: string;
    version?: string;
}

const CHECK_RESULT = {
    AVAILABLE: 0,
    NOT_INSTALLED: 1,
    AUTH_FAILED: 2,
    VERSION_KNOWN_BAD: 3,
} as const;

/** 已知有毛病的 codex 版本:这几个版本从标准输入喂内容时会卡死。下面 probeCodexVersion 探到它们
 *  会真的拦下、提示用户升级(不是靠注释提醒,是代码里真处理)。 */
const KNOWN_BAD_VERSIONS: string[] = ["0.120.0", "0.120.1", "0.120.2"];

/**
 * codex 认识的"思考深度"档位,从浅到深六档。这份名单是 codex 服务端定死的,传名单外的值会被直接拒绝。
 * 默认用 medium(中等),够用又省钱;需要它想得更深时,由调用处明确指定 xhigh。
 */
/** 接受的推理档位。run 用它校验传入值,所以它就是运行时契约;
 *  校验 skill 散文写的档位时直接 import 它,不另抄一份。 */
export const REASONING_EFFORTS: readonly string[] = ["none", "minimal", "low", "medium", "high", "xhigh"];
const DEFAULT_REASONING_EFFORT = "medium";

export const CODEX_RUN_STATUS = {
    OK: "ok",
    AUTH_FAILED: "auth_failed",
    TIMEOUT: "timeout",
    NO_CONTENT: "no_content",
    FAILED: "failed",
    UNAVAILABLE: "unavailable",
    VERSION_BAD: "version_bad",
} as const;
export type CodexRunStatus = (typeof CODEX_RUN_STATUS)[keyof typeof CODEX_RUN_STATUS];

/** codex 跑一轮花掉的 token 数(用来算钱)。codex 结束时会单独发一条"用量"消息,数据从那里取;
 *  要是整轮跑完都没等到那条消息(比如中途断了),这里就是 null(表示"不知道花了多少")。 */
interface CodexTokenUsage {
    input_tokens: number;
    cached_input_tokens: number;
    output_tokens: number;
    reasoning_output_tokens: number;
}

interface CodexOutputAnalysis {
    has_content: boolean;
    assistant_messages: number;
    malformed_lines: number;
    agent_text: string;
    /** codex 干活的过程记录:它说的话,加上它每跑过的一条命令(只记命令本身,不记命令打印出来的内容——
     *  那内容可能含密钥等敏感文件,不能外传)。主要给调用它的 AI 在出岔子时兜底翻阅。 */
    trace: string;
    tokens: CodexTokenUsage | null;
    /** 这次对话的编号,codex 一开始就会给。留着它,下次就能用它接着这次的上下文继续聊。 */
    session_id: string | null;
    /** 失败原因的原文。codex 调 API 出错时,错误内容是夹在它正常输出里发回来的(而不是走报错通道),
     *  所以从那里取;要是那里也没有,再回头看报错通道的尾巴(stderr_tail)。 */
    error_reason: string | null;
    has_p1: boolean;
    has_recommendation: boolean;
    has_because: boolean;
    recommendation_valid: boolean;
    auth_failed: boolean;
    stderr: string | null;
    exitCode: number;
}

/** 过程记录最多保留多少字。超了就砍掉后面、并标一句"已截断";免得一段超长记录把调用它的 AI 的内存塞爆。 */
const TRACE_TOTAL_CAP = 20000;
/** 出错时,从报错信息末尾截多少字带回去。够看清哪里错了就行,不用整段搬回来。 */
const STDERR_TAIL_CAP = 500;

/* ---- 检查认证 ---- */

const AUTH_STRONG_MARKERS = [
    "401 unauthorized",
    "failed to refresh token",
    "invalid_grant",
    "invalid_api_key",
    "not authenticated",
];

const AUTH_WEAK_MARKERS = ["refresh_token", "exceeded retry limit"];
const AUTH_CONTEXT = ["401", "unauthorized", "auth"];

function detectAuthFailure(stderr: string): boolean {
    const clean = stderr.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").toLowerCase();
    if (AUTH_STRONG_MARKERS.some((m) => clean.includes(m))) {
        return true;
    }
    const hasWeak = AUTH_WEAK_MARKERS.some((m) => clean.includes(m));
    const hasContext = AUTH_CONTEXT.some((m) => clean.includes(m));
    return hasWeak && hasContext;
}

/* ---- 检查 codex 是否可用 ---- */

function probeCodexBinary(
    whichFn: (name: string) => string | null = (n) => Bun.which(n),
): CheckResult {
    const p = whichFn("codex");
    if (p) {
        return {available: true, exitCode: CHECK_RESULT.AVAILABLE, reason: `found at ${p}`};
    }
    return {available: false, exitCode: CHECK_RESULT.NOT_INSTALLED, reason: "codex CLI not found on PATH"};
}

function preferredCodexApiKey(
    env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
): string | null {
    const codex = (env["CODEX_API_KEY"] ?? "").trim();
    if (codex) {return codex;}
    const openai = (env["OPENAI_API_KEY"] ?? "").trim();
    return openai || null;
}

function codexChildEnv(
    env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
): Record<string, string | undefined> {
    const child = {...env};
    delete child["CODEX_API_KEY"];
    delete child["OPENAI_API_KEY"];
    const key = preferredCodexApiKey(env);
    if (key) {child["CODEX_API_KEY"] = key;}
    return child;
}

function probeCodexAuth(
    env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
    // codex 默认把登录信息存在 ~/.codex,用户可以用 CODEX_HOME 改到别处。这里认这个设置,
    // 免得把改了目录的用户错当成"没登录"。
    authFileCheck: () => boolean = () =>
        existsSync(`${process.env["CODEX_HOME"]?.trim() || `${process.env.HOME ?? "/root"}/.codex`}/auth.json`),
): CheckResult {
    // 密钥先去掉首尾空格:如果只剩一串空格,就当没设(否则会以为已认证,真去调用时才出错)。
    if (preferredCodexApiKey(env)) {
        return {available: true, exitCode: CHECK_RESULT.AVAILABLE, reason: "auth via API key (stable — no re-login across restarts)"};
    }
    if (authFileCheck()) {
        // 登录凭证存在,不代表还有效:它会过期,codex 会自动去续期,但能不能续上要真去调用才知道。
        // 所以这一步只确认"登录过",不担保"现在还能用"——真失效了,只会在实际调用时才暴露。
        return {available: true, exitCode: CHECK_RESULT.AVAILABLE, reason: "auth via login token (present, not live-verified — a dead token surfaces only at run time)"};
    }
    return {
        available: false,
        exitCode: CHECK_RESULT.AUTH_FAILED,
        reason: "no auth: run `codex login`, or set OPENAI_API_KEY / CODEX_API_KEY (no re-login)"
    };
}

function probeCodexVersion(
    versionFn: () => string | null = () => {
        try {
            const proc = Bun.spawnSync(["codex", "--version"], {stdout: "pipe", stderr: "pipe"});
            if (proc.exitCode !== 0) {
                return null;
            }
            return proc.stdout.toString().trim();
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
    const m = raw.match(/(\d+\.\d+\.\d+)/);
    if (!m || !m[1]) {
        return {
            available: true,
            exitCode: CHECK_RESULT.AVAILABLE,
            reason: `could not parse version from "${raw}" — proceeding`,
            version: raw
        };
    }
    const version = m[1];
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

/* ---- 输出解析 ---- */

function analyzeCodexStreams(stdout: string, stderrContent: string): CodexOutputAnalysis {
    const lines = stdout.split("\n").filter((l) => l.trim() !== "");
    let assistant_messages = 0;
    let malformed_lines = 0;
    const contents: string[] = [];
    const traceParts: string[] = [];
    let tokens: CodexTokenUsage | null = null;
    let session_id: string | null = null;
    let error_reason: string | null = null;

    for (const line of lines) {
        let obj: Record<string, unknown>;
        try {
            obj = JSON.parse(line);
        } catch {
            malformed_lines++;
            continue;
        }
        if (obj["type"] === "thread.started") {
            const tid = obj["thread_id"];
            if (typeof tid === "string" && tid.length > 0) {
                session_id = tid;
            }
            continue;
        }
        if (obj["type"] === "turn.completed") {
            tokens = parseUsage(obj["usage"]);
            continue;
        }
        if (obj["type"] === "error" || obj["type"] === "turn.failed") {
            // codex 报这类错有两种消息:一种把原因放在最外层,另一种包在里面一层。两种都取。
            // 它俩常一起来、内容一样,所以只认第一条,后面来的不再覆盖。
            const nested = (obj["error"] as Record<string, unknown> | undefined)?.["message"];
            const msg = typeof obj["message"] === "string" ? obj["message"] : typeof nested === "string" ? nested : null;
            if (msg && !error_reason) {
                error_reason = msg;
            }
            continue;
        }
        if (obj["type"] !== "item.completed") {
            // codex 每做一件事会发两条消息:开始一条、做完一条。这里只认"做完"那条;
            // 两条都收的话,过程记录里每条命令会重复出现两遍。
            continue;
        }
        const item = obj["item"] as Record<string, unknown> | undefined;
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
            const cmd = item["command"];
            if (typeof cmd === "string" && cmd.length > 0) {
                traceParts.push(`[codex ran] ${cmd}`);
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
    for (const c of contents) {
        for (const line of c.split("\n")) {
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

export function parseCodexImagegenOutput(
    stdout: string,
    outputDir: string,
): {imagePath: string; malformedLines: number} {
    const markers: string[] = [];
    let malformedLines = 0;
    for (const line of stdout.split("\n")) {
        if (line.trim() === "") {continue;}
        let event: Record<string, unknown>;
        try {
            event = JSON.parse(line) as Record<string, unknown>;
        } catch {
            malformedLines += 1;
            continue;
        }
        if (event["type"] !== "item.completed") {continue;}
        const item = event["item"] as Record<string, unknown> | undefined;
        if (item?.["type"] !== "agent_message" || typeof item["text"] !== "string") {continue;}
        for (const messageLine of item["text"].split("\n")) {
            const match = /^PARAX_IMAGE_SAVED=(.+)$/.exec(messageLine.trim());
            if (match?.[1]) {markers.push(match[1]);}
        }
    }
    if (markers.length !== 1) {
        throw new Error(markers.length === 0
            ? "Codex imagegen did not return the PARAX_IMAGE_SAVED marker"
            : "Codex imagegen returned multiple PARAX_IMAGE_SAVED markers");
    }
    const candidate = markers[0]!;
    if (!isAbsolute(candidate)) {throw new Error("Codex imagegen marker must contain an absolute path");}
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
    if (!statSync(imagePath).isFile()) {throw new Error("Codex imagegen marker must point to a file");}
    return {imagePath, malformedLines};
}

/** 文字超过上限就砍短,并在结尾标一句"已截断";没超就原样返回。 */
function capText(text: string, cap: number): string {
    return text.length > cap ? `${text.slice(0, cap)}…[truncated]` : text;
}

/**
 * 从 codex 的"用量"数据里取四项 token 计数。四项必须都是正常数字,才拼成对象返回;
 * 只要缺了一项、或某项不是数字(数据没来,或 codex 改了字段名),就返回 null,让调用处按
 * "花了多少不知道"处理。这里故意不给缺失项填 0:把没测到的当成真实的 0,会谎报花了多少钱,
 * 也会让 codex 悄悄改了格式这件事无声溜过去。真正是 0 的照常收下(0 也是有效数字)。
 */
function parseUsage(raw: unknown): CodexTokenUsage | null {
    if (!raw || typeof raw !== "object") {
        return null;
    }
    const u = raw as Record<string, unknown>;
    const keys = ["input_tokens", "cached_input_tokens", "output_tokens", "reasoning_output_tokens"] as const;
    if (keys.some((k) => typeof u[k] !== "number" || !Number.isFinite(u[k]))) {
        return null;
    }
    return {
        input_tokens: u.input_tokens as number,
        cached_input_tokens: u.cached_input_tokens as number,
        output_tokens: u.output_tokens as number,
        reasoning_output_tokens: u.reasoning_output_tokens as number,
    };
}

/* ---- git helper (detect 子命令与会话档案用) ---- */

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

/* ---- run/resume 执行主干 ---- */

/**
 * run 和 resume 两个子命令共用的主流程:查 codex 好不好用 → 启动它(卡住就强制结束)→
 * 解析它的输出 → 拼成一份 JSON 结果打印出来。
 * 只有设了环境变量 CODEX_SAVE_SESSION=1、且这轮成功时,才会把对话存档,结果里的
 * session_saved 说明存没存成。
 * @param codexArgv 拼好的完整 codex 命令(run 和 resume 的差异部分由调用处拼好)
 * @param mode 这次调用的用途标签(review / challenge / consult),原样回填进结果,供调用处区分
 * @param prompt 要问 codex 的内容,从标准输入喂给它
 * @param repoRoot 仓库根目录,用来算出对话存档该写到哪
 * @param cwd codex 运行时所在的目录;resume 子命令不认"-C 指定仓库"这个参数,只能靠这个目录定位仓库(不传则不指定)
 * @returns 退出码:成功 0,其余 1
 */
function execCodexToStdout(codexArgv: string[], mode: string, prompt: string, repoRoot: string, cwd?: string): number {
    // 认证方式不同,失败后的补救提示也不同:用 API 密钥的提示换密钥,用账号登录的提示重新登录。
    const hasApiKey = preferredCodexApiKey() !== null;

    const p = probeCodex();
    if (!p.available || p.exitCode === CHECK_RESULT.VERSION_KNOWN_BAD) {
        const status =
            p.exitCode === CHECK_RESULT.AUTH_FAILED
                ? CODEX_RUN_STATUS.AUTH_FAILED
                : p.exitCode === CHECK_RESULT.VERSION_KNOWN_BAD
                    ? CODEX_RUN_STATUS.VERSION_BAD
                    : CODEX_RUN_STATUS.UNAVAILABLE;
        process.stdout.write(
            JSON.stringify({
                status,
                mode,
                agent_text: "",
                recommendation_valid: false,
                auth_failed: status === CODEX_RUN_STATUS.AUTH_FAILED,
                reason: p.reason ?? CODEX_RUN_STATUS.UNAVAILABLE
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
        const proc = Bun.spawnSync(codexArgv, {
            stdin: Buffer.from(prompt),
            stdout: "pipe",
            stderr: "pipe",
            timeout: TIMEOUT_MS,
            killSignal: "SIGKILL",
            env: codexChildEnv(),
            ...(cwd ? {cwd} : {}),
        });
        stdout = proc.stdout ? proc.stdout.toString() : "";
        stderrOut = proc.stderr ? proc.stderr.toString() : "";
        exitCode = proc.exitCode ?? -1;
        signalCode = proc.signalCode ?? null;
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        process.stdout.write(JSON.stringify({status: CODEX_RUN_STATUS.UNAVAILABLE, mode, reason: `spawn failed: ${msg}`}));
        return 1;
    }

    // 报错信息的尾巴始终一起带回去:超时或失败时,调用它的 AI 有原文可看,不用瞎猜。
    const stderr_tail = stderrOut.trim() ? stderrOut.trim().slice(-STDERR_TAIL_CAP) : null;

    if (exitCode < 0 && signalCode) {
        // 进程被信号结束分两种:真跑满了时限,那是超时;还没到时限就死了,那是被系统强杀或自己崩了
        //(比如内存爆了、程序崩溃)。把"崩了"谎报成"超时",会误导调用方傻等着加时重试,所以如实说死因。
        const elapsedMs = Date.now() - startedAt;
        const timedOut = elapsedMs >= TIMEOUT_MS;
        process.stdout.write(
            JSON.stringify({
                status: timedOut ? CODEX_RUN_STATUS.TIMEOUT : CODEX_RUN_STATUS.FAILED,
                mode,
                agent_text: "",
                recommendation_valid: false,
                stderr_tail,
                reason: timedOut
                    ? `codex exec exceeded ${TIMEOUT_MS}ms (killed by ${signalCode})`
                    : `codex killed by ${signalCode} after ${elapsedMs}ms, before the ${TIMEOUT_MS}ms budget — external kill or crash, not a timeout`
            }),
        );
        return 1;
    }

    const a = analyzeCodexStreams(stdout, stderrOut);
    let status: CodexRunStatus;
    // 认证失败只在这轮没成功时定性:成功轮 stderr 里的瞬时认证噪声(重试后续上了)不推翻好结果。
    if (a.auth_failed && (exitCode !== 0 || !a.has_content)) {
        status = CODEX_RUN_STATUS.AUTH_FAILED;
    } else if (exitCode !== 0) {
        status = CODEX_RUN_STATUS.FAILED;
    } else if (!a.has_content) {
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
        reason = hasApiKey
            ? "codex auth failed at run time — the API key (CODEX_API_KEY/OPENAI_API_KEY) was rejected; check or replace it"
            : "codex auth failed at run time (login token likely expired) — run `codex login`, or set OPENAI_API_KEY / CODEX_API_KEY to avoid re-login";
    } else if (status === CODEX_RUN_STATUS.FAILED) {
        reason = a.error_reason ?? "failed (no error event in output; see stderr_tail)";
    } else if (status === CODEX_RUN_STATUS.NO_CONTENT) {
        reason = a.error_reason
            ?? (a.malformed_lines > 0
                ? `no_content (${a.malformed_lines} unparseable output lines — codex JSON output format may have drifted; recapture per test/fixtures/README.md)`
                : CODEX_RUN_STATUS.NO_CONTENT);
    } else {
        reason = status;
    }

    // 存对话是"要明确打开才生效"(设 CODEX_SAVE_SESSION=1)。流水线里的自动调用,和你手动延续的
    // 对话,走的是同一个入口;默认一律不存,否则流水线每跑一次,就会把你正接着聊的那次对话记录覆盖掉。
    const session_saved =
        process.env["CODEX_SAVE_SESSION"] === "1" && status === CODEX_RUN_STATUS.OK && a.session_id
            ? saveSession(repoRoot, a.session_id)
            : false;

    process.stdout.write(
        JSON.stringify({
            status,
            mode,
            agent_text: a.agent_text,
            trace: a.trace,
            tokens: a.tokens,
            session_id: a.session_id,
            session_saved,
            stderr_tail,
            malformed_lines: a.malformed_lines,
            recommendation_valid: a.recommendation_valid,
            has_p1: a.has_p1,
            // 这个标记跟最终判定走:哪怕成功那轮的报错信息里偶然带了认证字样,也不让"成功"和"认证失败"自相矛盾
            auth_failed: status === CODEX_RUN_STATUS.AUTH_FAILED,
            exit_code: exitCode,
            reason
        }),
    );
    return status === CODEX_RUN_STATUS.OK ? 0 : 1;
}

function execCodexImagegenToStdout(prompt: string, outputDir: string, repoRoot: string): number {
    const probe = probeCodex();
    if (!probe.available || probe.exitCode === CHECK_RESULT.VERSION_KNOWN_BAD) {
        process.stdout.write(JSON.stringify({
            status: probe.exitCode === CHECK_RESULT.AUTH_FAILED
                ? CODEX_RUN_STATUS.AUTH_FAILED
                : probe.exitCode === CHECK_RESULT.VERSION_KNOWN_BAD
                    ? CODEX_RUN_STATUS.VERSION_BAD
                    : CODEX_RUN_STATUS.UNAVAILABLE,
            image_path: null,
            reason: probe.reason ?? "Codex imagegen unavailable",
        }));
        return 1;
    }
    let resolvedOutput: string;
    try {
        resolvedOutput = realpathSync(resolve(outputDir));
        if (!statSync(resolvedOutput).isDirectory()) {throw new Error("not a directory");}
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
                if (!line.trim()) {return false;}
                try { JSON.parse(line); return false; } catch { return true; }
            }).length,
            exit_code: result.exitCode ?? 0,
        }));
        return 1;
    }
}

/**
 * 把对话存档(覆盖式写):记下对话编号、分支名、存档时间。写失败不算大事——"接着聊"只是锦上添花,
 * 不能因为存档没写成就拖垮主结果,所以这里只回报存没存成。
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
 * 对话存档文件的路径。关键约束:算这个路径的方式,必须和模板里读它的方式完全一样——两边都是
 * 由仓库地址(没有就用目录路径)经同一个 slugify 算出项目代号(模板那边直接调 `parax-slug.ts`)。
 * 任何一边改了算法,写进去和读出来就对不上。
 */
function sessionFilePath(repoRoot: string): string {
    const remote = git(["remote", "get-url", "origin"], repoRoot);
    const slug = slugify(remote || repoRoot);
    return `${projectDir(slug)}/codex-session.json`;
}

/* ---- dispatch ---- */

/** codex_reviews 总开关:disabled 且非显式 /codex(PARAX_CODEX_EXPLICIT=1)时,拦下所有付费调用。 */
function codexReviewsBlocked(): boolean {
    return getConfigValue("codex_reviews") === "disabled" && process.env["PARAX_CODEX_EXPLICIT"] !== "1";
}

/** CLI 接受的子命令。进门先按它挡一道,所以这张表就是运行时契约本身:表里删一项,
 *  那个子命令当场不能用;加一项却没写 case,或写了 case 却不在表里,都编译不过。
 *  校验 skill 散文写的调用时直接 import 它,不另抄清单。 */
export const CODEX_SUBCOMMANDS = ["probe", "detect", "parse", "run", "resume", "imagegen"] as const;
type CodexSubcommand = (typeof CODEX_SUBCOMMANDS)[number];

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CodexArgs =
    | {cmd: "probe" | "detect"; ignoredArgs: string[]}
    | {cmd: "parse"; stderrPath: string; ignoredArgs: string[]}
    | {cmd: "run"; mode: string; effort: string; ignoredArgs: string[]}
    | {cmd: "resume"; sessionId: string; ignoredArgs: string[]}
    | {cmd: "imagegen"; outputDir: string; ignoredArgs: string[]};

export type CodexArgvParseResult = {ok: true; value: CodexArgs} | {ok: false; error: string};

function isPlaceholder(value: string): boolean {
    return /^[<{$]/.test(value) || value.includes("{{");
}

/** 解析完整 argv。mode 与尾随参数历史上不校验,这里显式保留这项兼容行为。 */
export function parseCodexArgv(
    argv: readonly string[],
    options: {allowPlaceholders?: boolean} = {},
): CodexArgvParseResult {
    const [rawCmd = "", ...args] = argv;
    if (!(CODEX_SUBCOMMANDS as readonly string[]).includes(rawCmd)) {
        return {ok: false, error: `unknown subcommand (${CODEX_SUBCOMMANDS.join(" | ")})`};
    }
    const cmd = rawCmd as CodexSubcommand;
    if (cmd === "probe" || cmd === "detect") {
        return {ok: true, value: {cmd, ignoredArgs: args}};
    }
    if (cmd === "parse") {
        return {ok: true, value: {cmd, stderrPath: args[0] ?? "/dev/null", ignoredArgs: args.slice(1)}};
    }
    if (cmd === "imagegen") {
        const outputDir = args[0] ?? "";
        if (!(options.allowPlaceholders && isPlaceholder(outputDir)) && !isAbsolute(outputDir)) {
            return {ok: false, error: "imagegen requires an absolute output directory"};
        }
        return {ok: true, value: {cmd, outputDir, ignoredArgs: args.slice(1)}};
    }
    if (cmd === "run") {
        const mode = args[0] ?? "consult";
        const effort = args[1] ?? DEFAULT_REASONING_EFFORT;
        if (!(options.allowPlaceholders && isPlaceholder(effort)) && !REASONING_EFFORTS.includes(effort)) {
            return {
                ok: false,
                error: `invalid reasoning effort "${effort}"; valid: ${REASONING_EFFORTS.join(" / ")}`,
            };
        }
        return {ok: true, value: {cmd, mode, effort, ignoredArgs: args.slice(2)}};
    }
    const sessionId = args[0] ?? "";
    if (!(options.allowPlaceholders && isPlaceholder(sessionId)) && !SESSION_ID_RE.test(sessionId)) {
        return {
            ok: false,
            error: sessionId
                ? `invalid session id "${sessionId}" (expect a UUID from the session file)`
                : "resume requires a session id: bun parax-codex.ts resume <session-id> (prompt on stdin)",
        };
    }
    return {ok: true, value: {cmd, sessionId, ignoredArgs: args.slice(1)}};
}

function dispatch(argv: readonly string[]): number {
    const rawCmd = argv[0] ?? "";
    if (!(CODEX_SUBCOMMANDS as readonly string[]).includes(rawCmd)) {
        process.stderr.write(`codex: unknown subcommand (${CODEX_SUBCOMMANDS.join(" | ")})\n`);
        return 1;
    }
    // 保留原顺序:总开关先于付费子命令的其余 argv 校验。
    if ((rawCmd === "run" || rawCmd === "resume") && codexReviewsBlocked()) {
        const mode = rawCmd === "run" ? argv[1] ?? "consult" : "consult";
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
        const mode = rawCmd === "run" ? argv[1] ?? "consult" : "consult";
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
                const version = probeCodexVersion();
                process.stdout.write(JSON.stringify(version));
                return version.exitCode;
            } catch (err: unknown) {
                const msg = err instanceof Error ? err.message : String(err);
                process.stdout.write(
                    JSON.stringify({
                        available: false,
                        exitCode: CHECK_RESULT.NOT_INSTALLED,
                        reason: `probe error: ${msg}`
                    }),
                );
                return CHECK_RESULT.NOT_INSTALLED;
            }
        }
        /** 开发调试用:探测主分支。目前没有任何 skill 用到它,先留着供手动调用。 */
        case "detect": {
            const ref = git(["symbolic-ref", "refs/remotes/origin/HEAD"]);
            let base = ref.match(/([^/]+)$/)?.[1] ?? "";
            if (!base) {
                for (const b of ["main", "master"]) {
                    if (git(["rev-parse", "--verify", b])) {
                        base = b;
                        break;
                    }
                }
            }
            if (!base) {
                base = "main";
            }
            const out =
                git(["diff", `origin/${base}`, "--stat"]) ||
                git(["diff", base, "--stat"]);
            const diff_exists = out.trim().length > 0;
            process.stdout.write(
                JSON.stringify({diff_exists, suggested_mode: diff_exists ? "review" : "ask"}),
            );
            return 0;
        }
        case "parse": {
            const stdin = readFileSync("/dev/stdin", "utf8");
            let stderr = "";
            try {
                stderr = readFileSync(args.stderrPath, "utf8");
            } catch {
                // 文件不存在或读不了 → 当作没有报错信息
            }
            const r = analyzeCodexStreams(stdin, stderr);
            process.stdout.write(JSON.stringify(r));
            return r.exitCode;
        }
        case "imagegen": {
            const prompt = readFileSync("/dev/stdin", "utf8");
            const repoRoot = process.env["REPO_ROOT"] ?? process.cwd();
            return execCodexImagegenToStdout(prompt, args.outputDir, repoRoot);
        }
        case "run": {
            const prompt = readFileSync("/dev/stdin", "utf8");
            const repoRoot = process.env["REPO_ROOT"] ?? process.cwd();
            // 联网检索显式钉死为开(tools.web_search=true):评审时可现查外部事实
            // (库维护状态/已知漏洞),不依赖本机 config.toml 或 CLI 版本默认值。
            // --json 供调用方结构化解析。
            return execCodexToStdout(
                ["codex", "exec", "-", "-C", repoRoot, "-s", "read-only", "-c", `model_reasoning_effort="${args.effort}"`, "-c", "tools.web_search=true", "--json"],
                args.mode,
                prompt,
                repoRoot,
            );
        }
        case "resume": {
            const prompt = readFileSync("/dev/stdin", "utf8");
            const repoRoot = process.env["REPO_ROOT"] ?? process.cwd();
            // 恢复旧对话时,codex 的命令写法和开新对话不一样,有三处区别:
            // ① 提问内容改从标准输入喂进去(而不是拼在命令里)——一段很长的提问(比如一整篇计划)拼进命令会
            //    超长度上限,还会暴露在系统进程列表里,不安全;
            // ② 恢复模式不认"-C 指定仓库、-s 只读"这两个参数,所以仓库靠运行目录定位、只读改用 -c sandbox_mode 写;
            // ③ 不带思考深度档位——恢复的是原来那次对话,沿用它自己的设置。
            //    例外是行为攸关的配置(沙箱、联网):与开新对话一样逐次重申,不赌继承。
            return execCodexToStdout(
                ["codex", "exec", "resume", args.sessionId, "-", "-c", 'sandbox_mode="read-only"', "-c", "tools.web_search=true", "--json"],
                "consult",
                prompt,
                repoRoot,
                repoRoot,
            );
        }
    }
}

function main(): void {
    process.exit(dispatch(process.argv.slice(2)));
}

if (import.meta.main) {
    main();
}
