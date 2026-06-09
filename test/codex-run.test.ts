// codex-run.test.ts — 统一适配器 run.ts 的核心编排测试(注入 probe/spawn,不真调 codex)。
// 链路:probe → 不可用即降级(不 spawn)→ spawn codex → 分析 → 结构化结果。永不抛、永不阻塞。
import { describe, expect, test } from "bun:test";
import { runCodexOutsideVoice } from "../skills/codex/scripts/run.ts";
import { CHECK_RESULT } from "../lib/external-check.ts";

const okProbe = () => ({ available: true, exitCode: CHECK_RESULT.AVAILABLE });
function agentLine(text: string): string {
  return JSON.stringify({ type: "item.completed", item: { type: "agent_message", text } }) + "\n";
}

describe("runCodexOutsideVoice", () => {
  test("正常:codex 出 agent_message → status ok + 逐字原文 + 元数据", () => {
    const r = runCodexOutsideVoice("review this", {
      probe: okProbe,
      spawn: () => ({ stdout: agentLine("[P1] risk\nRecommendation: fix because reason"), stderr: "", exitCode: 0 }),
    });
    expect(r.status).toBe("ok");
    expect(r.agent_text).toContain("[P1] risk");
    expect(r.agent_text).toContain("Recommendation: fix because reason");
    expect(r.has_p1).toBe(true);
    expect(r.recommendation_valid).toBe(true);
    expect(r.format_valid).toBe(true);
  });

  test("probe 不可用 → 不 spawn,status unavailable", () => {
    let spawned = false;
    const r = runCodexOutsideVoice("x", {
      probe: () => ({ available: false, exitCode: CHECK_RESULT.NOT_INSTALLED, reason: "no codex" }),
      spawn: () => { spawned = true; return { stdout: "", stderr: "", exitCode: 0 }; },
    });
    expect(spawned).toBe(false);
    expect(r.status).toBe("unavailable");
  });

  test("probe 认证未配置 → status auth_failed,不 spawn", () => {
    const r = runCodexOutsideVoice("x", {
      probe: () => ({ available: false, exitCode: CHECK_RESULT.AUTH_FAILED, reason: "no auth" }),
      spawn: () => ({ stdout: "", stderr: "", exitCode: 0 }),
    });
    expect(r.status).toBe("auth_failed");
  });

  test("运行期 stderr 认证失败(401) → status auth_failed", () => {
    const r = runCodexOutsideVoice("x", {
      probe: okProbe,
      spawn: () => ({ stdout: "", stderr: "Failed to refresh token: 401 Unauthorized", exitCode: 1 }),
    });
    expect(r.status).toBe("auth_failed");
  });

  test("有内容但 Recommendation 格式不对 → status ok + format_valid false(不算失败)", () => {
    const r = runCodexOutsideVoice("x", {
      probe: okProbe,
      spawn: () => ({ stdout: agentLine("[P2] minor note, no rec line"), stderr: "", exitCode: 0 }),
    });
    expect(r.status).toBe("ok");
    expect(r.format_valid).toBe(false);
  });

  test("spawn 抛错 → status unavailable,不外抛", () => {
    const r = runCodexOutsideVoice("x", {
      probe: okProbe,
      spawn: () => { throw new Error("spawn boom"); },
    });
    expect(r.status).toBe("unavailable");
  });

  test("非零退出但有部分内容 → 内容保留", () => {
    const r = runCodexOutsideVoice("x", {
      probe: okProbe,
      spawn: () => ({ stdout: agentLine("partial finding"), stderr: "transport error", exitCode: 1 }),
    });
    expect(r.agent_text).toContain("partial finding");
  });

  test("无内容(只有 thread/turn) → status no_content", () => {
    const r = runCodexOutsideVoice("x", {
      probe: okProbe,
      spawn: () => ({ stdout: JSON.stringify({ type: "turn.completed" }) + "\n", stderr: "", exitCode: 0 }),
    });
    expect(r.status).toBe("no_content");
  });

  test("结果只含 codex 一票,无合并/共识字段", () => {
    const r = runCodexOutsideVoice("x", {
      probe: okProbe,
      spawn: () => ({ stdout: agentLine("ok"), stderr: "", exitCode: 0 }),
    });
    expect(r).not.toHaveProperty("consensus");
    expect(r).not.toHaveProperty("merge");
    expect(r).not.toHaveProperty("disagreement");
  });
});
