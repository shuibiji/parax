/**
 * @fileoverview 解析 codex JSONL 输出(stdin=codex 原始 stdout)。
 * 用法: bun parax-codex-parse.ts [stderrPath]
 */
import { readFileSync } from "node:fs";
import { analyzeCodexStreams } from "../lib/codex-probe.ts";

// stdin 是 codex --json 的原始输出,可能很大但不该缺——读不到就崩
const stdin = readFileSync("/dev/stdin", "utf8");

// stderr 文件是可选的:不传 → 空串,解析侧 detectAuthFailure 对空串直接跳过
let stderr = "";
const stderrPath = process.argv[2] ?? "/dev/null";
try {
  stderr = readFileSync(stderrPath, "utf8");
} catch {
  // 文件缺失/不可读 → 空 stderr,不影响主路径
}

const r = analyzeCodexStreams(stdin, stderr);
process.stdout.write(JSON.stringify(r));
process.exit(r.exitCode);
