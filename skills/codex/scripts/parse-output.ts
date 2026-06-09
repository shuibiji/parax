// parse-output.ts — 解析 codex JSONL stdout + stderr, 出结构化结论。
// 用法: bun parse-output.ts <stderrPath> < stdin_jsonl
// stdout: JSON {has_content, assistant_messages, malformed_lines, has_p1, has_recommendation, has_because, recommendation_valid, stderr, exitCode}
// exit 0=有内容+格式OK, 1=格式fail, 2=无内容

import { readFileSync } from "node:fs";

export interface CodexOutputAnalysis {
  has_content: boolean;
  assistant_messages: number;
  malformed_lines: number;
  has_p1: boolean;
  has_recommendation: boolean;
  has_because: boolean;
  recommendation_valid: boolean;
  stderr: string | null;
  exitCode: number;
}

/** 拼接所有 assistant 消息的 content,排除 ``` 代码块部分后做 P1/recommendation 检查。 */
export function analyzeCodexOutput(stdin: string, stderrPath: string): CodexOutputAnalysis {
  const lines = stdin.split("\n").filter((l) => l.trim() !== "");
  let assistant_messages = 0;
  let malformed_lines = 0;
  const contents: string[] = [];

  for (const line of lines) {
    let obj: Record<string, unknown>;
    try { obj = JSON.parse(line); } catch { malformed_lines++; continue; }
    if (obj["type"] === "assistant") {
      assistant_messages++;
      const msg = obj["message"] as Record<string, unknown> | undefined;
      if (msg && typeof msg["content"] === "string") {
        contents.push(msg["content"] as string);
      }
    }
  }

  const has_content = assistant_messages > 0;
  // 排除 ``` ... ``` 代码块,只在非代码部分搜 P1
  const textNoFences = contents.join("\n").replace(/```[\s\S]*?```/g, "");
  const has_p1 = /\[P1\]/.test(textNoFences);

  // 逐行查:非代码块的 assistant 内容中,有 ^Recommendation: 的行,该行含 because
  let has_recommendation = false;
  let has_because = false;
  for (const c of contents) {
    for (const line of c.split("\n")) {
      if (/^Recommendation:/.test(line)) {
        has_recommendation = true;
        if (/because/.test(line)) has_because = true;
      }
    }
  }
  const recommendation_valid = has_recommendation && has_because;

  let stderr: string | null = null;
  try { const s = readFileSync(stderrPath, "utf8").trim(); if (s) stderr = s; } catch { /* missing OK */ }

  let exitCode: number;
  if (!has_content) exitCode = 2;
  else if (!recommendation_valid) exitCode = 1;
  else exitCode = 0;

  return { has_content, assistant_messages, malformed_lines, has_p1, has_recommendation, has_because, recommendation_valid, stderr, exitCode };
}

function main(): void {
  const stderrPath = process.argv[2] ?? "/dev/null";
  const stdin = require("node:fs").readFileSync("/dev/stdin", "utf8");
  const result = analyzeCodexOutput(stdin, stderrPath);
  process.stdout.write(JSON.stringify(result));
  process.exit(result.exitCode);
}

if (import.meta.main) { main(); }
