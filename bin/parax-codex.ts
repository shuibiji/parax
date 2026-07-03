/**
 * @fileoverview codex CLI 适配层:探活 + 模式检测 + 输出解析 + spawn 运行。
 * 用法: bun parax-codex.ts <probe|detect|parse|run> [args...]
 */
import {existsSync, readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";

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

const KNOWN_BAD_VERSIONS: string[] = ["0.120.0", "0.120.1", "0.120.2"];

interface CodexOutputAnalysis {
    has_content: boolean;
    assistant_messages: number;
    malformed_lines: number;
    agent_text: string;
    has_p1: boolean;
    has_recommendation: boolean;
    has_because: boolean;
    recommendation_valid: boolean;
    auth_failed: boolean;
    stderr: string | null;
    exitCode: number;
}

/* ---- 认证检测 ---- */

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

/* ---- 探活函数 ---- */

function probeCodexBinary(
    whichFn: (name: string) => string | null = (n) => Bun.which(n),
): CheckResult {
    const p = whichFn("codex");
    if (p) {
        return {available: true, exitCode: CHECK_RESULT.AVAILABLE, reason: `found at ${p}`};
    }
    return {available: false, exitCode: CHECK_RESULT.NOT_INSTALLED, reason: "codex CLI not found on PATH"};
}

function probeCodexAuth(
    env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
    // CODEX_HOME 覆盖 codex 状态目录(默认 ~/.codex);认它才不会误判设了 CODEX_HOME 的用户未认证。
    authFileCheck: () => boolean = () =>
        existsSync(`${process.env["CODEX_HOME"]?.trim() || `${process.env.HOME ?? "/root"}/.codex`}/auth.json`),
): CheckResult {
    // env key 先去空白:全空白的 key 不算配置(否则会假装已认证、真跑才炸)。
    if ((env["CODEX_API_KEY"] ?? "").trim() || (env["OPENAI_API_KEY"] ?? "").trim()) {
        return {available: true, exitCode: CHECK_RESULT.AVAILABLE, reason: "auth via API key (stable — no re-login across restarts)"};
    }
    if (authFileCheck()) {
        // 登录 token 存在≠仍有效:access token 会过期、靠 refresh 续;能否续成功只有真跑才知道。
        // 故探活只确认"配了认证",不保证活着——死 token 只会在运行时暴露为 auth_failed。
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

    for (const line of lines) {
        let obj: Record<string, unknown>;
        try {
            obj = JSON.parse(line);
        } catch {
            malformed_lines++;
            continue;
        }
        if (obj["type"] !== "item.completed") {
            continue;
        }
        const item = obj["item"] as Record<string, unknown> | undefined;
        if (!item || item["type"] !== "agent_message") {
            continue;
        }
        const text = item["text"];
        if (typeof text === "string" && text.length > 0) {
            assistant_messages++;
            contents.push(text);
        }
    }

    const has_content = assistant_messages > 0;
    const agent_text = contents.join("\n");
    // 软门宁可误报 FAIL(用户瞥一眼逐字输出即可)也不能漏判 PASS(静默放过真正的严重发现),
    // 所以三条都偏保守:① 不剥围栏——整篇被三反引号围栏包住时剥了会全漏;② 不锚位置——发现可写成
    // "先描述后标记"(- foo [P1]),锚行首会漏;③ 只窄删 "no [P1]" 短语本身、不吃整行,否则同
    // 行后面的真发现会被误删,且只吃同行空白([ \t],不含换行,否则会跨行吞掉下一行行首的
    // 真发现)。删掉否定短语后,原文任意位置出现 [P1] 即判有严重发现。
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
    const auth_failed = detectAuthFailure(stderrContent);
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
        has_p1,
        has_recommendation,
        has_because,
        recommendation_valid,
        auth_failed,
        stderr,
        exitCode
    };
}

/* ---- git helper (detect 子命令用) ---- */

function git(args: string[]): string {
    try {
        return execFileSync("git", args, {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        }).trim();
    } catch {
        return "";
    }
}

/* ---- dispatch ---- */

function dispatch(cmd: string): number {
    switch (cmd) {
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
        /** 开发/调试工具:分支探测。当前无 skill 接线,保留供手动使用。 */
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
            const stderrPath = process.argv[3] ?? "/dev/null";
            try {
                stderr = readFileSync(stderrPath, "utf8");
            } catch {
                // 文件缺失/不可读 → 空 stderr
            }
            const r = analyzeCodexStreams(stdin, stderr);
            process.stdout.write(JSON.stringify(r));
            return r.exitCode;
        }
        case "run": {
            const mode = process.argv[3] ?? "consult";
            const prompt = readFileSync("/dev/stdin", "utf8");
            const repoRoot = process.env["REPO_ROOT"] ?? process.cwd();
            // 运行时认证失败的补救话术按认证模式分:API key 被拒 → 换 key;登录 token 死 → 重登。
            const hasApiKey = !!((process.env["CODEX_API_KEY"] ?? "").trim() || (process.env["OPENAI_API_KEY"] ?? "").trim());

            const p = probeCodex();
            if (!p.available || p.exitCode === CHECK_RESULT.VERSION_KNOWN_BAD) {
                const status =
                    p.exitCode === CHECK_RESULT.AUTH_FAILED
                        ? "auth_failed"
                        : p.exitCode === CHECK_RESULT.VERSION_KNOWN_BAD
                            ? "version_bad"
                            : "unavailable";
                process.stdout.write(
                    JSON.stringify({
                        status,
                        mode,
                        agent_text: "",
                        recommendation_valid: false,
                        auth_failed: status === "auth_failed",
                        reason: p.reason ?? "unavailable"
                    }),
                );
                return 1;
            }

            const TIMEOUT_MS = Number(process.env["CODEX_TIMEOUT_MS"]) || 300_000;
            let stdout = "";
            let stderrOut = "";
            let exitCode = -1;
            let signalCode: string | null = null;

            try {
                const proc = Bun.spawnSync(
                    ["codex", "exec", "-", "-C", repoRoot, "-s", "read-only", "-c", 'model_reasoning_effort="medium"', "--json"],
                    {stdin: Buffer.from(prompt), stdout: "pipe", stderr: "pipe", timeout: TIMEOUT_MS},
                );
                stdout = proc.stdout ? proc.stdout.toString() : "";
                stderrOut = proc.stderr ? proc.stderr.toString() : "";
                exitCode = proc.exitCode ?? -1;
                signalCode = proc.signalCode ?? null;
            } catch (err: unknown) {
                const msg = err instanceof Error ? err.message : String(err);
                process.stdout.write(JSON.stringify({status: "unavailable", mode, reason: `spawn failed: ${msg}`}));
                return 1;
            }

            if (exitCode < 0 && signalCode) {
                process.stdout.write(
                    JSON.stringify({
                        status: "timeout",
                        mode,
                        agent_text: "",
                        recommendation_valid: false,
                        reason: `codex exec exceeded ${TIMEOUT_MS}ms (killed by ${signalCode})`
                    }),
                );
                return 1;
            }

            const a = analyzeCodexStreams(stdout, stderrOut);
            let status: string;
            if (a.auth_failed) {
                status = "auth_failed";
            } else if (exitCode !== 0) {
                status = "failed";
            } else if (!a.has_content) {
                status = "no_content";
            } else {
                status = "ok";
            }

            process.stdout.write(
                JSON.stringify({
                    status,
                    mode,
                    agent_text: a.agent_text,
                    recommendation_valid: a.recommendation_valid,
                    has_p1: a.has_p1,
                    auth_failed: a.auth_failed,
                    exit_code: exitCode,
                    reason: status !== "auth_failed"
                        ? status
                        : hasApiKey
                            ? "codex auth failed at run time — the API key (CODEX_API_KEY/OPENAI_API_KEY) was rejected; check or replace it"
                            : "codex auth failed at run time (login token likely expired) — run `codex login`, or set OPENAI_API_KEY / CODEX_API_KEY to avoid re-login"
                }),
            );
            return status === "ok" ? 0 : 1;
        }
        default: {
            process.stderr.write("codex: unknown subcommand (probe | detect | parse | run)\n");
            return 1;
        }
    }
}

function main(): void {
    process.exit(dispatch(process.argv[2] ?? ""));
}

if (import.meta.main) {
    main();
}
