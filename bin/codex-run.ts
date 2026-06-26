/**
 * @fileoverview 跑 codex(从 stdin 读 prompt)。stdout=JSON。
 * 用法: bun codex-run.ts [mode]
 */
import { readFileSync } from "node:fs";
import { probeCodex, analyzeCodexStreams, CHECK_RESULT, type CheckResult } from "../lib/codex-probe.ts";

const mode = process.argv[2] ?? "consult";
const prompt = readFileSync("/dev/stdin", "utf8");
const repoRoot = process.env["REPO_ROOT"] ?? process.cwd();

// 探活
const p = probeCodex();
if (!p.available || p.exitCode === CHECK_RESULT.VERSION_KNOWN_BAD) {
  const status = p.exitCode === CHECK_RESULT.AUTH_FAILED ? "auth_failed"
    : p.exitCode === CHECK_RESULT.VERSION_KNOWN_BAD ? "version_bad"
    : "unavailable";
  process.stdout.write(JSON.stringify({ status, mode, agent_text: "", recommendation_valid: false, auth_failed: status === "auth_failed", reason: p.reason ?? "unavailable" }));
  process.exit(1);
}

// spawn: 原生 timeout 由运行时强制(到点 SIGTERM kill),不走事件循环,卡死不会无限挂。
const TIMEOUT_MS = Number(process.env["CODEX_TIMEOUT_MS"]) || 300_000;
let stdout = "", stderr = "", exitCode = -1, signalCode: string | null = null;
try {
  const proc = Bun.spawnSync(
    ["codex", "exec", "-", "-C", repoRoot, "-s", "read-only", "-c", "model_reasoning_effort=\"medium\"", "--json"],
    { stdin: Buffer.from(prompt), stdout: "pipe", stderr: "pipe", timeout: TIMEOUT_MS },
  );
  stdout = proc.stdout ? proc.stdout.toString() : "";
  stderr = proc.stderr ? proc.stderr.toString() : "";
  exitCode = proc.exitCode ?? -1;
  signalCode = proc.signalCode ?? null;
} catch (err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  process.stdout.write(JSON.stringify({ status: "unavailable", mode, reason: `spawn failed: ${msg}` }));
  process.exit(1);
}
// 到点被信号 kill(exitCode 为 null)→ 判超时,不把半截输出当结果解析。
if (exitCode < 0 && signalCode) {
  process.stdout.write(JSON.stringify({ status: "timeout", mode, agent_text: "", recommendation_valid: false, reason: `codex exec exceeded ${TIMEOUT_MS}ms (killed by ${signalCode})` }));
  process.exit(1);
}

// 解析
const a = analyzeCodexStreams(stdout, stderr);
let status: string;
if (a.auth_failed) { status = "auth_failed"; }
else if (exitCode !== 0) { status = "failed"; } // 非零退出:即便吐了内容也不算成功
else if (!a.has_content) { status = "no_content"; }
else { status = "ok"; }

process.stdout.write(JSON.stringify({ status, mode, agent_text: a.agent_text, recommendation_valid: a.recommendation_valid, has_p1: a.has_p1, auth_failed: a.auth_failed, exit_code: exitCode, reason: status }));
process.exit(status === "ok" ? 0 : 1);
