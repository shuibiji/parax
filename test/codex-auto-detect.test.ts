// codex-auto-detect.test.ts — detect git diff + plan files for action suggestion.
import { describe, expect, test } from "bun:test";
import { autoDetectAction } from "../skills/codex/scripts/auto-detect.ts";

describe("autoDetectAction", () => {
  test("diff has output → review", () => {
    const r = autoDetectAction(
      () => " file1.ts | 5 +++--",  // diff has output
      () => null,
    );
    expect(r.suggested_action).toBe("review");
    expect(r.diff_exists).toBe(true);
  });

  test("diff empty, plan exists → review-plan", () => {
    const r = autoDetectAction(
      () => "",
      () => "wjq-main-123-design-20260609.md",
    );
    expect(r.suggested_action).toBe("review-plan");
    expect(r.diff_exists).toBe(false);
    expect(r.plan_exists).toBe(true);
  });

  test("diff empty, no plan → ask-user", () => {
    const r = autoDetectAction(
      () => "",
      () => null,
    );
    expect(r.suggested_action).toBe("ask-user");
  });

  test("diff function throws → diff_exists false", () => {
    const r = autoDetectAction(
      () => { throw new Error("no git"); },
      () => null,
    );
    expect(r.diff_exists).toBe(false);
    expect(r.suggested_action).toBe("ask-user");
  });
});
