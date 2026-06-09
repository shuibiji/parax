// codex-parse-output.test.ts — parse codex JSONL stdout + stderr.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeCodexOutput } from "../skills/codex/scripts/parse-output.ts";

function jl(lines: string[]): string { return lines.join("\n") + "\n"; }
function j(type: string, content: string): string {
  return JSON.stringify({ type, message: { content } });
}

function tmpStderr(content = ""): string {
  const dir = mkdtempSync(join(tmpdir(), "sf-cpx-"));
  const p = join(dir, "stderr.txt");
  if (content) {writeFileSync(p, content, "utf8");}
  return p;
}

describe("analyzeCodexOutput", () => {
  test("3 assistant messages + Recommendation → OK", () => {
    const r = analyzeCodexOutput(jl([
      j("assistant", "found a bug"),
      j("assistant", "Recommendation: fix auth.ts:42 because it leaks user data"),
      j("assistant", "[P1] SQL injection"),
    ]), tmpStderr());
    expect(r.has_content).toBe(true);
    expect(r.assistant_messages).toBe(3);
    expect(r.malformed_lines).toBe(0);
    expect(r.has_p1).toBe(true);
    expect(r.has_recommendation).toBe(true);
    expect(r.has_because).toBe(true);
    expect(r.recommendation_valid).toBe(true);
    expect(r.exitCode).toBe(0);
  });

  test("empty stdin → no content, exit 2", () => {
    const r = analyzeCodexOutput("", tmpStderr());
    expect(r.has_content).toBe(false);
    expect(r.exitCode).toBe(2);
  });

  test("non-JSON lines → skipped, not crashed", () => {
    const r = analyzeCodexOutput(jl([
      "garbage line",
      j("assistant", "valid message"),
      "more garbage",
    ]), tmpStderr());
    expect(r.has_content).toBe(true);
    expect(r.assistant_messages).toBe(1);
    expect(r.malformed_lines).toBe(2);
  });

  test("delta + item types → ignored, no content", () => {
    const r = analyzeCodexOutput(jl([
      JSON.stringify({ type: "delta", delta: "x" }),
      JSON.stringify({ type: "item.completed", item: {} }),
    ]), tmpStderr());
    expect(r.has_content).toBe(false);
    expect(r.assistant_messages).toBe(0);
  });

  test("[P1] inside code fence → NOT counted", () => {
    const r = analyzeCodexOutput(jl([
      j("assistant", '```\n[P1]\n```'),
      j("assistant", "no P1 here"),
    ]), tmpStderr());
    expect(r.has_p1).toBe(false);
  });

  test("because outside Recommendation line → NOT counted", () => {
    const r = analyzeCodexOutput(jl([
      j("assistant", "this is because of a bug"),
      j("assistant", "Recommendation: fix something for efficiency"),
    ]), tmpStderr());
    expect(r.has_because).toBe(false);
    expect(r.recommendation_valid).toBe(false);
  });

  test("stderr present → captured", () => {
    const r = analyzeCodexOutput(jl([j("assistant", "ok")]), tmpStderr("auth error"));
    expect(r.stderr).toContain("auth error");
  });
});
