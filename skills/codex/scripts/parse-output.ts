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
  agent_text: string;
  has_p1: boolean;
  has_recommendation: boolean;
  has_because: boolean;
  recommendation_valid: boolean;
  auth_failed: boolean;
  stderr: string | null;
  exitCode: number;
}

/** 纯核心:输入 stdout + stderr 字符串(供 run.ts 进程内复用,不读文件)。 */
export function analyzeCodexStreams(stdout: string, stderrContent: string): CodexOutputAnalysis {
  const lines = stdout.split("\n").filter((l) => l.trim() !== "");
  let assistant_messages = 0;
  let malformed_lines = 0;
  const contents: string[] = [];

  for (const line of lines) {
    let obj: Record<string, unknown>;
    try { obj = JSON.parse(line); } catch { malformed_lines++; continue; }
    if (obj["type"] !== "item.completed") { continue; }
    const item = obj["item"] as Record<string, unknown> | undefined;
    if (!item || item["type"] !== "agent_message") { continue; }
    const text = item["text"];
    if (typeof text === "string" && text.length > 0) {
      assistant_messages++;
      contents.push(text);
    }
  }

  const has_content = assistant_messages > 0;
  const agent_text = contents.join("\n");
  const textNoFences = agent_text.replace(/```[\s\S]*?```/g, "");
  const has_p1 = /\[P1\]/.test(textNoFences);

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
  const auth_failed = detectAuthFailure(stderrContent);
  const stderr: string | null = stderrContent.trim() ? stderrContent.trim() : null;

  let exitCode: number;
  if (!has_content) { exitCode = 2; }
  else if (!recommendation_valid) { exitCode = 1; }
  else { exitCode = 0; }

  return { has_content, assistant_messages, malformed_lines, agent_text, has_p1, has_recommendation, has_because, recommendation_valid, auth_failed, stderr, exitCode };
}

/** 文件版:读 stderr 文件后委托给 analyzeCodexStreams(CLI/旧调用方用)。 */
export function analyzeCodexOutput(stdin: string, stderrPath: string): CodexOutputAnalysis {
  let rawStderr = "";
  try { rawStderr = readFileSync(stderrPath, "utf8"); } catch { /* missing OK */ }
  return analyzeCodexStreams(stdin, rawStderr);
}

function main(): void {
  const stderrPath = process.argv[2] ?? "/dev/null";
  const stdin = require("node:fs").readFileSync("/dev/stdin", "utf8");
  const result = analyzeCodexOutput(stdin, stderrPath);
  process.stdout.write(JSON.stringify(result));
  process.exit(result.exitCode);
}

if (import.meta.main) { main(); }
