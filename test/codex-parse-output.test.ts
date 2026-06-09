// codex-parse-output.test.ts — 解析 codex --json 真实输出 + stderr 认证判定。
// 真实 schema(实测两次一致):item.completed/agent_message 承载正文,thread/turn.* 无正文。
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeCodexOutput } from "../skills/codex/scripts/parse-output.ts";

function jl(lines: string[]): string { return lines.join("\n") + "\n"; }
/** 真实 agent_message 行。 */
function msg(text: string): string {
  return JSON.stringify({ type: "item.completed", item: { type: "agent_message", text } });
}
const THREAD = JSON.stringify({ type: "thread.started", thread_id: "x" });
const TURN_START = JSON.stringify({ type: "turn.started" });
const TURN_DONE = JSON.stringify({ type: "turn.completed", usage: { input_tokens: 1 } });

function tmpStderr(content = ""): string {
  const dir = mkdtempSync(join(tmpdir(), "sf-cpx-"));
  const p = join(dir, "stderr.txt");
  if (content) { writeFileSync(p, content, "utf8"); }
  return p;
}

describe("analyzeCodexOutput — real codex --json shape", () => {
  test("agent_message 计为正文,Recommendation 可检出", () => {
    const r = analyzeCodexOutput(jl([
      THREAD, TURN_START,
      msg("[P1] SQL injection\n\nRecommendation: P1 first because injection exposes data"),
      TURN_DONE,
    ]), tmpStderr());
    expect(r.has_content).toBe(true);
    expect(r.assistant_messages).toBe(1);
    expect(r.has_p1).toBe(true);
    expect(r.has_recommendation).toBe(true);
    expect(r.has_because).toBe(true);
    expect(r.recommendation_valid).toBe(true);
    expect(r.exitCode).toBe(0);
  });

  test("只有 thread/turn.* 无 agent_message → 无正文,exit 2", () => {
    const r = analyzeCodexOutput(jl([THREAD, TURN_START, TURN_DONE]), tmpStderr());
    expect(r.has_content).toBe(false);
    expect(r.assistant_messages).toBe(0);
    expect(r.exitCode).toBe(2);
  });

  test("agent_message 缺/空 text → 不计正文,也不计 malformed", () => {
    const r = analyzeCodexOutput(jl([
      JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "" } }),
      JSON.stringify({ type: "item.completed", item: { type: "agent_message" } }),
    ]), tmpStderr());
    expect(r.assistant_messages).toBe(0);
    expect(r.malformed_lines).toBe(0);
  });

  test("非 JSON 行 → malformed,有效行仍解析", () => {
    const r = analyzeCodexOutput(jl(["garbage", msg("ok"), "more garbage"]), tmpStderr());
    expect(r.assistant_messages).toBe(1);
    expect(r.malformed_lines).toBe(2);
  });

  test("未知 type / item.type → 忽略(不计正文也不计 malformed)", () => {
    const r = analyzeCodexOutput(jl([
      JSON.stringify({ type: "item.completed", item: { type: "reasoning", text: "thinking" } }),
      JSON.stringify({ type: "some.future.event" }),
      msg("real"),
    ]), tmpStderr());
    expect(r.assistant_messages).toBe(1);
    expect(r.malformed_lines).toBe(0);
  });

  test("多条 agent_message 以换行拼接,Recommendation 行仍可检出", () => {
    const r = analyzeCodexOutput(jl([
      msg("[P1] first risk"),
      msg("Recommendation: fix P1 because it leaks data"),
    ]), tmpStderr());
    expect(r.assistant_messages).toBe(2);
    expect(r.has_recommendation).toBe(true);
    expect(r.has_because).toBe(true);
  });

  test("[P1] 只在代码块里 → 不算", () => {
    const r = analyzeCodexOutput(jl([msg("```\n[P1]\n```\nno p1 outside")]), tmpStderr());
    expect(r.has_p1).toBe(false);
  });

  test("空 stdin → 无正文 exit 2", () => {
    const r = analyzeCodexOutput("", tmpStderr());
    expect(r.has_content).toBe(false);
    expect(r.exitCode).toBe(2);
  });
});

describe("analyzeCodexOutput — auth_failed from stderr", () => {
  test("stderr 强标记 → auth_failed true", () => {
    const r = analyzeCodexOutput(jl([TURN_DONE]), tmpStderr("Failed to refresh token: 401 Unauthorized"));
    expect(r.auth_failed).toBe(true);
  });

  test("stderr 仅 429 限流 → auth_failed false", () => {
    const r = analyzeCodexOutput(jl([msg("ok")]), tmpStderr("exceeded retry limit, last status: 429 Too Many Requests"));
    expect(r.auth_failed).toBe(false);
  });

  test("干净 stderr → auth_failed false", () => {
    const r = analyzeCodexOutput(jl([msg("ok")]), tmpStderr("Reading additional input from stdin..."));
    expect(r.auth_failed).toBe(false);
  });
});
