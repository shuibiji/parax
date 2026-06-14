/**
 * @fileoverview 解析 codex --json 真实输出 + stderr, 出结构化结论(CLI 入口,逻辑在 lib/codex)。
 * 用法: bun sf-codex-parse.ts <stderrPath> < stdin_jsonl
 * stdout: JSON {has_content, assistant_messages, malformed_lines, has_p1, has_recommendation, has_because, recommendation_valid, auth_failed, stderr, exitCode}
 * exit 0=有内容+格式OK, 1=格式fail, 2=无内容
 */
import { readFileSync } from "node:fs";
import { analyzeCodexStreams, type CodexOutputAnalysis } from "../lib/codex.ts";

/** 文件版:读 stderr 文件后委托给纯核心(stderr 文件缺失按空处理)。 */
export function analyzeCodexOutput(stdin: string, stderrPath: string): CodexOutputAnalysis {
  let rawStderr = "";
  try { rawStderr = readFileSync(stderrPath, "utf8"); } catch { /* missing OK */ }
  return analyzeCodexStreams(stdin, rawStderr);
}

function main(): void {
  const stderrPath = process.argv[2] ?? "/dev/null";
  const stdin = readFileSync("/dev/stdin", "utf8");
  const result = analyzeCodexOutput(stdin, stderrPath);
  process.stdout.write(JSON.stringify(result));
  process.exit(result.exitCode);
}

if (import.meta.main) { main(); }
