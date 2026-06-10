// sf-codex-run.ts — codex 统一适配器(外部声音 + 独立 /codex 的执行步共用)。
// 链路:probe → 不可用即降级(不 spawn)→ spawn codex exec --json → analyzeCodexStreams → 结构化结果。
// 设计要点:
//   - 只产出 codex 这一票的数据(逐字 agent_text + 元数据),不做合并/共识(那是调用方的事)。
//   - 永不抛、永不阻塞:一切失败都落到一个 status。
//   - prompt 经 argv 数组 + stdin('-')传入,绝不拼进 shell(防注入)。
//   - 超时用 AbortController 杀子进程;不带已废弃的 web_search_cached flag。
import { probeCodex, detectAuthFailure, type CheckResult, CHECK_RESULT } from "../lib/external-check.ts";
import { analyzeCodexStreams } from "./sf-codex-parse.ts";

export type CodexRunStatus = "ok" | "auth_failed" | "unavailable" | "no_content";

export interface CodexRunResult {
  status: CodexRunStatus;
  mode: string;
  agent_text: string;       // codex 逐字原文(供调用方套 CODEX SAYS 外壳)
  format_valid: boolean;    // Recommendation 格式是否完好(与 status 解耦)
  has_p1: boolean;          // 驱动 GATE: PASS/FAIL
  recommendation_valid: boolean;
  auth_failed: boolean;
  exit_code: number;        // codex 进程退出码
  reason: string;           // 简短原因(不含 stderr 原文,避免泄漏 token/路径)
}

/** 子进程结果:stdout(JSONL)、stderr、退出码。 */
export interface SpawnResult { stdout: string; stderr: string; exitCode: number; }

export interface RunOpts {
  probe?: () => CheckResult;
  spawn?: (prompt: string) => SpawnResult;
  mode?: string;
}

/** 核心编排(probe/spawn 可注入供测试)。 */
export function runCodexOutsideVoice(prompt: string, opts: RunOpts = {}): CodexRunResult {
  const mode = opts.mode ?? "consult";
  const probe = opts.probe ?? probeCodex;
  const spawn = opts.spawn ?? defaultSpawn;

  const base = { mode, agent_text: "", format_valid: false, has_p1: false, recommendation_valid: false, auth_failed: false, exit_code: -1 };

  // 1. 探活:不可用直接降级,绝不 spawn。认证未配置 → auth_failed,其余 → unavailable。
  const p = probe();
  if (!p.available) {
    const status: CodexRunStatus = p.exitCode === CHECK_RESULT.AUTH_FAILED ? "auth_failed" : "unavailable";
    return { ...base, status, auth_failed: status === "auth_failed", reason: p.reason ?? "codex unavailable" };
  }

  // 2. 真发命令:spawn 抛错 → 降级 unavailable,不外抛。
  let out: SpawnResult;
  try {
    out = spawn(prompt);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ...base, status: "unavailable", reason: `codex spawn failed: ${msg}` };
  }

  // 3. 分析 stdout+stderr(复用 parse-output 纯核心)。
  const a = analyzeCodexStreams(out.stdout, out.stderr);

  // 4. 定 status:认证失败优先;无内容次之;否则 ok(格式问题不算失败,单列 format_valid)。
  let status: CodexRunStatus;
  if (a.auth_failed) { status = "auth_failed"; }
  else if (!a.has_content) { status = "no_content"; }
  else { status = "ok"; }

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

/** 默认 spawn:argv 数组(无 shell)、prompt 走 stdin('-')、600s 超时杀子进程。 */
function defaultSpawn(prompt: string): SpawnResult {
  const repoRoot = process.env["REPO_ROOT"] ?? process.cwd();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 600_000);
  try {
    // prompt 用 '-' 让 codex 从 stdin 读(官方支持),内容经 stdin 写入,绝不进 argv 字符串。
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

function main(): void {
  // CLI:prompt 从 stdin 读,mode 作可选第一参。输出结构化 JSON;exit 码 advisory。
  const mode = process.argv[2] ?? "consult";
  const prompt = require("node:fs").readFileSync("/dev/stdin", "utf8");
  const result = runCodexOutsideVoice(prompt, { mode });
  process.stdout.write(JSON.stringify(result));
  process.exit(result.status === "ok" ? 0 : 1);
}

if (import.meta.main) { main(); }
