// external-check.ts — 外部工具可用性探测的共享类型(codex/codegraph 等)。
// 每种工具 probe 逻辑独立(按 SF 单用途 bin/ 模式),这里只放返回类型和常量。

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

/** codex 已知坏版本列表。先在运行时留空;遇到真实 bug 版本再往里填。 */
export const KNOWN_BAD_VERSIONS: string[] = [];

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
    return { available: true, exitCode: CHECK_RESULT.AVAILABLE };
  }
  if (authFileCheck()) {
    return { available: true, exitCode: CHECK_RESULT.AVAILABLE, reason: "auth.json found" };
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
    return { available: true, exitCode: CHECK_RESULT.VERSION_KNOWN_BAD, reason: `known-bad version ${version}`, version };
  }
  return { available: true, exitCode: CHECK_RESULT.AVAILABLE, version };
}
