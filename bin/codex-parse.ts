/**
 * @fileoverview 解析 codex JSONL 输出。stdin=codex stdout, stdout=JSON。
 * 用法: bun codex-parse.ts [stderrPath]
 */
import { readFileSync } from "node:fs";
import { analyzeCodexStreams } from "../lib/codex-probe.ts";

const stdin = readFileSync("/dev/stdin", "utf8");
let stderr = "";
const stderrPath = process.argv[2] ?? "/dev/null";
try { stderr = readFileSync(stderrPath, "utf8"); } catch { /* missing → empty */ }
const r = analyzeCodexStreams(stdin, stderr);
process.stdout.write(JSON.stringify(r));
process.exit(r.exitCode);
