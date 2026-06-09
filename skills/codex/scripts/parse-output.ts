// parse-output.ts — 解析 codex --json 真实输出 + stderr, 出结构化结论。
// 用法: bun parse-output.ts <stderrPath> < stdin_jsonl
// 真实 schema(实测):正文 = type==="item.completed" 且 item.type==="agent_message",文本在 item.text;
//   thread.started / turn.started / turn.completed 无正文;其他 type/item.type 一律忽略。
// stdout: JSON {has_content, assistant_messages, malformed_lines, has_p1, has_recommendation, has_because, recommendation_valid, auth_failed, stderr, exitCode}
// exit 0=有内容+格式OK, 1=格式fail, 2=无内容

import { readFileSync } from "node:fs";
import { detectAuthFailure } from "../../../lib/external-check.ts";

export interface CodexOutputAnalysis {
  has_content: boolean;
  assistant_messages: number;
  malformed_lines: number;
  has_p1: boolean;
  has_recommendation: boolean;
  has_because: boolean;
  recommendation_valid: boolean;
  auth_failed: boolean;
  stderr: string | null;
  exitCode: number;
}

/** 收集 agent_message 文本,排除 ``` 代码块后做 P1/recommendation 检查;stderr 判认证失败。 */
export function analyzeCodexOutput(stdin: string, stderrPath: string): CodexOutputAnalysis {
  const lines = stdin.split("\n").filter((l) => l.trim() !== "");
  let assistant_messages = 0;
  let malformed_lines = 0;
  const contents: string[] = [];

  for (const line of lines) {
    let obj: Record<string, unknown>;
    try { obj = JSON.parse(line); } catch { malformed_lines++; continue; }
    // 只认 item.completed + agent_message;其余事件/item 类型(thread/turn.*、reasoning、未来 delta)忽略。
    if (obj["type"] !== "item.completed") { continue; }
    const item = obj["item"] as Record<string, unknown> | undefined;
    if (!item || item["type"] !== "agent_message") { continue; }
    const text = item["text"];
    // 缺/空/非字符串 text → 不计正文,也不算 malformed(是结构合法但无内容)。
    if (typeof text === "string" && text.length > 0) {
      assistant_messages++;
      contents.push(text);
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
        if (/because/.test(line)) { has_because = true; }
      }
    }
  }
  const recommendation_valid = has_recommendation && has_because;

  // stderr 原文用于认证判定;trim 后非空才回填到结果(供调用方展示)。
  let rawStderr = "";
  try { rawStderr = readFileSync(stderrPath, "utf8"); } catch { /* missing OK */ }
  const stderr: string | null = rawStderr.trim() ? rawStderr.trim() : null;
  const auth_failed = detectAuthFailure(rawStderr);

  let exitCode: number;
  if (!has_content) { exitCode = 2; }
  else if (!recommendation_valid) { exitCode = 1; }
  else { exitCode = 0; }

  return { has_content, assistant_messages, malformed_lines, has_p1, has_recommendation, has_because, recommendation_valid, auth_failed, stderr, exitCode };
}

function main(): void {
  const stderrPath = process.argv[2] ?? "/dev/null";
  const stdin = require("node:fs").readFileSync("/dev/stdin", "utf8");
  const result = analyzeCodexOutput(stdin, stderrPath);
  process.stdout.write(JSON.stringify(result));
  process.exit(result.exitCode);
}

if (import.meta.main) { main(); }
