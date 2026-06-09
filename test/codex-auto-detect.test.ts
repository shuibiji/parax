// codex-auto-detect.test.ts — detect git diff + plan files for action suggestion.
import { describe, expect, test } from "bun:test";
import { autoDetectAction } from "../skills/codex/scripts/auto-detect.ts";

describe("autoDetectAction", () => {
  const MODES = ["review", "consult", "ask"];

  test("有 diff → 建议 review 模式", () => {
    const r = autoDetectAction(() => " file1.ts | 5 +++--", () => null);
    expect(r.suggested_mode).toBe("review");
    expect(r.diff_exists).toBe(true);
  });

  test("无 diff 但有 plan → 建议 consult 模式", () => {
    const r = autoDetectAction(() => "", () => "wjq-main-123-design-20260609.md");
    expect(r.suggested_mode).toBe("consult");
    expect(r.diff_exists).toBe(false);
    expect(r.plan_exists).toBe(true);
  });

  test("无 diff 无 plan → ask(让用户决定)", () => {
    const r = autoDetectAction(() => "", () => null);
    expect(r.suggested_mode).toBe("ask");
  });

  test("diff 函数抛错 → diff_exists false, ask", () => {
    const r = autoDetectAction(() => { throw new Error("no git"); }, () => null);
    expect(r.diff_exists).toBe(false);
    expect(r.suggested_mode).toBe("ask");
  });

  test("建议值永远在 {review, consult, ask} 内", () => {
    for (const [d, p] of [[" x | 1 +", null], ["", "plan.md"], ["", null]] as [string, string | null][]) {
      const r = autoDetectAction(() => d, () => p);
      expect(MODES).toContain(r.suggested_mode);
    }
  });
});
