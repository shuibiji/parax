/**
 * @fileoverview codex skill 的唯一命令入口(四合一多命令分发)。
 * 用法: bun codex.ts <cmd> [arg]
 *   probe          → 探活(CLI+认证+版本)。JSON {available,exitCode,reason,version?}。exit 0=可用/1=未装/2=认证失败/3=版本已知坏
 *   detect         → 光秃秃 /codex 的模式建议。JSON {diff_exists,suggested_mode}。exit 0
 *   parse <stderr> ← stdin: codex jsonl → JSON {has_content,...}。exit 0=有内容+格式OK/1=格式坏/2=无内容
 *   run <mode>     ← stdin: prompt → JSON {status,agent_text,...}。exit 0=ok/1=其它
 * 传参约定:子命令 + 至多一个位置参;大块数据(prompt / jsonl)一律走 stdin。
 * 业务核心(探活/输出解析)住 lib/codex.ts,本文件只做编排 + 分发。
 */
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import {
  probeCodex,
  probeCodexBinary,
  probeCodexAuth,
  probeCodexVersion,
  detectAuthFailure,
  analyzeCodexStreams,
  CHECK_RESULT,
  type CheckResult,
  type CodexOutputAnalysis,
} from "../lib/codex.ts";

// ── 类型 ────────────────────────────────────────────────────────────────
export type CodexRunStatus = "ok" | "auth_failed" | "unavailable" | "no_content";

export interface CodexRunResult {
  status: CodexRunStatus;
  mode: string;
  agent_text: string;       // codex 逐字原文(供调用方套 CODEX SAYS 外壳)
  format_valid: boolean;    // Recommendation 格式是否完好(与 status 解耦)
  has_p1: boolean;          // 驱动 review 模式的 PASS/FAIL
  recommendation_valid: boolean;
  auth_failed: boolean;
  exit_code: number;        // codex 进程退出码
  reason: string;           // 简短原因(不含 stderr 原文,避免泄漏 token/路径)
}

/** 子进程结果:stdout(JSONL)、stderr、退出码。 */
export interface SpawnResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface RunOpts {
  probe?: () => CheckResult;
  spawn?: (prompt: string) => SpawnResult;
  mode?: string;
}

export interface AutoDetectResult {
  diff_exists: boolean;
  suggested_mode: "review" | "ask";
}

// ── run:统一适配器(外部声音 + 独立 /codex 的执行步共用)────────────────────
/**
 * 编排 codex 一次调用:探活 → 不可用即降级(不 spawn)→ spawn → 解析 → 结构化结果。
 * 永不抛、永不阻塞,一切失败落到 status。probe/spawn 可注入供测试。
 */
export function runCodexOutsideVoice(prompt: string, opts: RunOpts = {}): CodexRunResult {
  const mode = opts.mode ?? "consult";
  const probe = opts.probe ?? probeCodex;
  const spawn = opts.spawn ?? defaultSpawn;
  const base = {
    mode,
    agent_text: "",
    format_valid: false,
    has_p1: false,
    recommendation_valid: false,
    auth_failed: false,
    exit_code: -1,
  };

  // 探活:不可用直接降级,绝不 spawn。认证未配置 → auth_failed,其余 → unavailable。
  const p = probe();
  if (!p.available) {
    const status: CodexRunStatus = p.exitCode === CHECK_RESULT.AUTH_FAILED ? "auth_failed" : "unavailable";
    return { ...base, status, auth_failed: status === "auth_failed", reason: p.reason ?? "codex unavailable" };
  }

  // 真发命令:spawn 抛错 → 降级 unavailable,不外抛。
  let out: SpawnResult;
  try {
    out = spawn(prompt);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ...base, status: "unavailable", reason: `codex spawn failed: ${msg}` };
  }

  // 解析 stdout+stderr,定 status:认证失败优先,无内容次之,否则 ok(格式问题单列 format_valid)。
  const a = analyzeCodexStreams(out.stdout, out.stderr);
  let status: CodexRunStatus;
  if (a.auth_failed) {
    status = "auth_failed";
  } else if (!a.has_content) {
    status = "no_content";
  } else {
    status = "ok";
  }

  return {
    status,
    mode,
    agent_text: a.agent_text,
    format_valid: a.recommendation_valid,
    has_p1: a.has_p1,
    recommendation_valid: a.recommendation_valid,
    auth_failed: a.auth_failed,
    exit_code: out.exitCode,
    reason: status === "ok" ? "ok" : status,
  };
}

/** 默认 spawn:argv 数组(无 shell)、prompt 走 stdin、read-only 沙箱、600s 超时杀子进程。 */
function defaultSpawn(prompt: string): SpawnResult {
  const repoRoot = process.env["REPO_ROOT"] ?? process.cwd();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 600_000);
  try {
    const proc = Bun.spawnSync(
      ["codex", "exec", "-", "-C", repoRoot, "-s", "read-only", "-c", "model_reasoning_effort=\"medium\"", "--json"],
      { stdin: Buffer.from(prompt), stdout: "pipe", stderr: "pipe", signal: ctl.signal },
    );
    return {
      stdout: proc.stdout ? proc.stdout.toString() : "",
      stderr: proc.stderr ? proc.stderr.toString() : "",
      exitCode: proc.exitCode ?? -1,
    };
  } finally {
    clearTimeout(timer);
  }
}

// ── detect:光秃秃 /codex 的模式建议(只用通用 git,不碰流水线产物)───────────
/**
 * 有"待处理改动" → 建议 review,否则 → ask(开放 consult)。diffFn 可注入供测试。
 * challenge 永不自动建议(对抗是用户主动选择,无法从仓库状态推断)。
 */
export function autoDetectAction(diffFn: () => string = defaultDiff): AutoDetectResult {
  let out = "";
  try {
    out = diffFn();
  } catch {
    // git 不可用 → 当无改动
  }
  const diff_exists = out.trim().length > 0;
  return { diff_exists, suggested_mode: diff_exists ? "review" : "ask" };
}

/** 跑一条 git,失败 / 无 git / 非仓库 → 空串(全程不抛)。 */
function git(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

/** base 分支名:origin 默认分支 → main → master → 兜底 main。 */
function resolveBase(): string {
  const ref = git("git symbolic-ref refs/remotes/origin/HEAD"); // refs/remotes/origin/<name>
  const m = ref.match(/([^/]+)$/);
  if (m) {
    return m[1]!;
  }
  for (const b of ["main", "master"]) {
    if (git(`git rev-parse --verify ${b}`)) {
      return b;
    }
  }
  return "main";
}

/**
 * 默认 diff 探测:对着 base 两点比(覆盖 已提交 + 已暂存 + 未暂存),origin/<base> 优先、退本地 <base>。
 * 两点 `git diff <base>` = base 提交 vs 当前工作树(未跟踪文件不算待审)。
 */
function defaultDiff(): string {
  const base = resolveBase();
  return git(`git diff origin/${base} --stat`) || git(`git diff ${base} --stat`);
}

// ── parse:解析 codex --json 输出(文件版,读 stderr 文件后委托给纯核心)────────
/** stderr 文件缺失按空处理;正文解析与认证判定走 lib/codex.ts 的纯核心。 */
export function analyzeCodexOutput(stdin: string, stderrPath: string): CodexOutputAnalysis {
  let rawStderr = "";
  try {
    rawStderr = readFileSync(stderrPath, "utf8");
  } catch {
    // stderr 文件缺失 → 按空
  }
  return analyzeCodexStreams(stdin, rawStderr);
}

// ── probe:探活链(CLI → 认证 → 版本),写 JSON 到 stdout,返回退出码 ────────────
/** 链式探活;写结果 JSON 到 stdout,返回退出码(不自己退出,交给 main 统一收口)。 */
function runProbe(): number {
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
    process.stdout.write(JSON.stringify({
      available: false,
      exitCode: CHECK_RESULT.NOT_INSTALLED,
      reason: `probe error: ${msg}`,
    }));
    return CHECK_RESULT.NOT_INSTALLED;
  }
}

// detectAuthFailure 由 lib 提供,这里 re-export 让消费方走单一入口(codex 相关一处取齐)。
export { detectAuthFailure };

// ── 分发 ────────────────────────────────────────────────────────────────
/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "probe": {
      return runProbe();
    }
    case "detect": {
      process.stdout.write(JSON.stringify(autoDetectAction()));
      return 0;
    }
    case "parse": {
      const stderrPath = process.argv[3] ?? "/dev/null";
      const r = analyzeCodexOutput(readFileSync("/dev/stdin", "utf8"), stderrPath);
      process.stdout.write(JSON.stringify(r));
      return r.exitCode;
    }
    case "run": {
      const mode = process.argv[3] ?? "consult";
      const r = runCodexOutsideVoice(readFileSync("/dev/stdin", "utf8"), { mode });
      process.stdout.write(JSON.stringify(r));
      return r.status === "ok" ? 0 : 1;
    }
    default: {
      process.stderr.write("codex: usage: bun codex.ts <probe | detect | parse <stderr> | run <mode>>\n");
      return 2;
    }
  }
}

function main(): void {
  process.exit(dispatch(process.argv[2] ?? ""));
}

if (import.meta.main) {
  main();
}
