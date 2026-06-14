/**
 * @fileoverview codex CLI 这个外部对象的家:探活链(binary→auth→version)+ 输出解析 + 认证失败判据。
 * 消费方:bin/sf-codex-probe(探活 CLI)、bin/sf-codex-parse(解析 CLI)、bin/sf-codex-run(适配器,两者都用)。
 */

/** 探测结论:可用 / 未安装 / 认证失败 / 版本已知坏。 */
export const CHECK_RESULT = {
  AVAILABLE: 0,
  NOT_INSTALLED: 1,
  AUTH_FAILED: 2,
  VERSION_KNOWN_BAD: 3,
} as const;

/** 探测结果:是否可用、退出码、原因说明、探测到的版本(可选)。 */
export interface CheckResult {
  available: boolean;
  exitCode: number;
  reason?: string;
  version?: string;
}

// codex 已知坏版本:这几个版本有 stdin 死锁。
// 与 SF 直接相关——run.ts 用 stdin('-')传 prompt,装到这些版本会卡死。遇新坏版本往里加。
export const KNOWN_BAD_VERSIONS: string[] = ["0.120.0", "0.120.1", "0.120.2"];

// 认证失败的 stderr 特征(出处:openai/codex issues #6036/#15754/#5456 等)。
// 强标记:单独命中即判认证失败。
const AUTH_STRONG_MARKERS = [
  "401 unauthorized",
  "failed to refresh token",
  "invalid_grant",
  "invalid_api_key",
  "not authenticated",
];
// 弱标记:这些串在网络/限流(429)时也会出现,故只在同时存在 auth 上下文时才算认证失败。
const AUTH_WEAK_MARKERS = ["refresh_token", "exceeded retry limit"];
// 注意:上下文不含裸 "token"——弱标记 refresh_token 自身含它会自我命中;真实认证失败均带 401/unauthorized。
const AUTH_CONTEXT = ["401", "unauthorized", "auth"];

/** 判 codex stderr 是否表示认证失败。
 *  先剥 ANSI 控制码再小写匹配;强标记直接命中,弱标记需配 auth 上下文(避免把 429 限流误判成认证)。 */
export function detectAuthFailure(stderr: string): boolean {
  // 剥 ANSI:CSI 序列 ESC [ ... 字母
  const clean = stderr.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").toLowerCase();
  if (AUTH_STRONG_MARKERS.some((m) => clean.includes(m))) {
    return true;
  }
  const hasWeak = AUTH_WEAK_MARKERS.some((m) => clean.includes(m));
  const hasContext = AUTH_CONTEXT.some((m) => clean.includes(m));
  return hasWeak && hasContext;
}

/** 探测 codex CLI 是否存在(可注入 which 参数供测试,默认用 Bun.which)。 */
export function probeCodexBinary(
  whichFn: (name: string) => string | null = (n) => Bun.which(n),
): CheckResult {
  const p = whichFn("codex");
  if (p) {
    return { available: true, exitCode: CHECK_RESULT.AVAILABLE, reason: `found at ${p}` };
  }
  return { available: false, exitCode: CHECK_RESULT.NOT_INSTALLED, reason: "codex CLI not found on PATH" };
}

/** 探测 codex 认证:环境变量 CODEX_API_KEY / OPENAI_API_KEY 或 ~/.codex/auth.json。
 *  authFileCheck 可注入供测试;默认读 ~/.codex/auth.json。 */
export function probeCodexAuth(
  env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
  authFileCheck: () => boolean = () => {
    const { existsSync } = require("node:fs") as typeof import("node:fs");
    const { homedir } = require("node:os") as typeof import("node:os");
    return existsSync(`${homedir()}/.codex/auth.json`);
  },
): CheckResult {
  if (env["CODEX_API_KEY"] || env["OPENAI_API_KEY"]) {
    return { available: true, exitCode: CHECK_RESULT.AVAILABLE, reason: "auth configured (not live-verified)" };
  }
  if (authFileCheck()) {
    return { available: true, exitCode: CHECK_RESULT.AVAILABLE, reason: "auth configured (not live-verified)" };
  }
  return { available: false, exitCode: CHECK_RESULT.AUTH_FAILED, reason: "no auth: set CODEX_API_KEY / OPENAI_API_KEY or run codex login" };
}

/** 探测 codex 版本。可注入 versionFn 供测试;默认调 codex --version。
 *  版本不可解析或命令失败 → 仍 available(未知版本只 warn,不阻塞)。 */
export function probeCodexVersion(
  versionFn: () => string | null = () => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10_000);
    try {
      const proc = Bun.spawnSync(["codex", "--version"], { stdout: "pipe", stderr: "pipe", signal: ctl.signal });
      if (proc.exitCode !== 0 || ctl.signal.aborted) {return null;}
      return proc.stdout.toString().trim();
    } finally {
      clearTimeout(t);
    }
  },
  badVersions: readonly string[] = KNOWN_BAD_VERSIONS,
): CheckResult {
  const raw = versionFn();
  if (!raw) {
    return { available: true, exitCode: CHECK_RESULT.AVAILABLE, reason: "could not determine version — proceeding" };
  }
  // codex --version 典型输出:"1.5.0" 或 "codex 1.5.0",取第一个三段数字
  const m = raw.match(/(\d+\.\d+\.\d+)/);
  if (!m || !m[1]) {
    return { available: true, exitCode: CHECK_RESULT.AVAILABLE, reason: `could not parse version from "${raw}" — proceeding`, version: raw };
  }
  const version = m[1];
  if (badVersions.includes(version)) {
    return { available: true, exitCode: CHECK_RESULT.VERSION_KNOWN_BAD, reason: `known-bad version ${version} (stdin deadlock) — consider running \`codex update\``, version };
  }
  return { available: true, exitCode: CHECK_RESULT.AVAILABLE, version };
}

/** 组合探活:CLI 在不在 → 认证配没配 → 版本。任一硬失败(binary/auth)即返回;
 *  版本已知坏(exit 3)是 advisory,仍 available。check.ts 与 run.ts 共用,避免重复链。 */
export function probeCodex(): CheckResult {
  const binary = probeCodexBinary();
  if (!binary.available) { return binary; }
  const auth = probeCodexAuth();
  if (!auth.available) { return auth; }
  return probeCodexVersion();
}

// ── 输出解析核心:sf-codex-parse 与 sf-codex-run 两个入口共用,故住 lib ──
// 真实 schema(实测):正文 = type==="item.completed" 且 item.type==="agent_message",文本在 item.text;
// thread.started / turn.started / turn.completed 无正文;其他 type/item.type 一律忽略。

export interface CodexOutputAnalysis {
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

/** 纯核心:输入 stdout + stderr 字符串(run.ts 进程内复用,不读文件)。 */
export function analyzeCodexStreams(stdout: string, stderrContent: string): CodexOutputAnalysis {
  const lines = stdout.split("\n").filter((l) => l.trim() !== "");
  let assistant_messages = 0;
  let malformed_lines = 0;
  const contents: string[] = [];

  for (const line of lines) {
    let obj: Record<string, unknown>;
    try { obj = JSON.parse(line); } catch { malformed_lines++; continue; }
    if (obj["type"] !== "item.completed") { continue; }
    const item = obj["item"] as Record<string, unknown> | undefined;
    if (!item || item["type"] !== "agent_message") { continue; }
    const text = item["text"];
    if (typeof text === "string" && text.length > 0) {
      assistant_messages++;
      contents.push(text);
    }
  }

  const has_content = assistant_messages > 0;
  const agent_text = contents.join("\n");
  const textNoFences = agent_text.replace(/```[\s\S]*?```/g, "");
  const has_p1 = /\[P1\]/.test(textNoFences);

  let has_recommendation = false;
  let has_because = false;
  for (const c of contents) {
    for (const line of c.split("\n")) {
      if (/^Recommendation:/.test(line)) {
        has_recommendation = true;
        if (/because/.test(line)) { has_because = true; }
      }
    }
  }
  const recommendation_valid = has_recommendation && has_because;
  const auth_failed = detectAuthFailure(stderrContent);
  const stderr: string | null = stderrContent.trim() ? stderrContent.trim() : null;

  let exitCode: number;
  if (!has_content) { exitCode = 2; }
  else if (!recommendation_valid) { exitCode = 1; }
  else { exitCode = 0; }

  return { has_content, assistant_messages, malformed_lines, agent_text, has_p1, has_recommendation, has_because, recommendation_valid, auth_failed, stderr, exitCode };
}
