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
  const status = p.exitCode === CHECK_RESULT.AUTH_FAILED ? "auth_failed" : "unavailable";
  process.stdout.write(JSON.stringify({ status, mode, agent_text: "", recommendation_valid: false, auth_failed: status === "auth_failed", reason: p.reason ?? "unavailable" }));
  process.exit(1);
}

// spawn
const ctl = new AbortController();
const timer = setTimeout(() => ctl.abort(), 600_000);
let stdout = "", stderr = "", exitCode = -1;
try {
  const proc = Bun.spawnSync(
    ["codex", "exec", "-", "-C", repoRoot, "-s", "read-only", "-c", "model_reasoning_effort=\"medium\"", "--json"],
    { stdin: Buffer.from(prompt), stdout: "pipe", stderr: "pipe", signal: ctl.signal },
  );
  stdout = proc.stdout ? proc.stdout.toString() : "";
  stderr = proc.stderr ? proc.stderr.toString() : "";
  exitCode = proc.exitCode ?? -1;
} catch (err: unknown) {
  clearTimeout(timer);
  const msg = err instanceof Error ? err.message : String(err);
  process.stdout.write(JSON.stringify({ status: "unavailable", mode, reason: `spawn failed: ${msg}` }));
  process.exit(1);
}
clearTimeout(timer);

// 解析
const a = analyzeCodexStreams(stdout, stderr);
let status: string;
if (a.auth_failed) { status = "auth_failed"; }
else if (!a.has_content) { status = "no_content"; }
else { status = "ok"; }

process.stdout.write(JSON.stringify({ status, mode, agent_text: a.agent_text, recommendation_valid: a.recommendation_valid, has_p1: a.has_p1, auth_failed: a.auth_failed, exit_code: exitCode, reason: status }));
process.exit(status === "ok" ? 0 : 1);
