// review-fix.test.ts — review→implement 整改任务的字段契约校验。
import { describe, expect, test } from "bun:test";
import { validateReviewFixTask, REVIEW_FIX_PHASE } from "../lib/review-fix.ts";

const ok = {
  phase: "review-fix",
  source_finding: "SEC-1: unquoted shell var at bin/x.ts:12",
  behavior_change: false,
  files: ["bin/x.ts"],
  verify: ["bun test test/x.test.ts"],
};

describe("validateReviewFixTask (review-fix 契约)", () => {
  test("合法任务 → valid, 无错误", () => {
    const r = validateReviewFixTask(ok);
    expect(r.valid).toBe(true);
    expect(r.errors).toEqual([]);
  });

  test("phase 必须是 review-fix", () => {
    expect(validateReviewFixTask({ ...ok, phase: "implement" }).valid).toBe(false);
    expect(REVIEW_FIX_PHASE).toBe("review-fix");
  });

  test("source_finding 不能空", () => {
    expect(validateReviewFixTask({ ...ok, source_finding: "" }).valid).toBe(false);
  });

  test("behavior_change 必须是布尔", () => {
    expect(validateReviewFixTask({ ...ok, behavior_change: "false" }).valid).toBe(false);
  });

  test("files 非空字符串数组", () => {
    expect(validateReviewFixTask({ ...ok, files: [] }).valid).toBe(false);
    expect(validateReviewFixTask({ ...ok, files: "bin/x.ts" }).valid).toBe(false);
    expect(validateReviewFixTask({ ...ok, files: [""] }).valid).toBe(false);
  });

  test("verify 非空字符串数组", () => {
    expect(validateReviewFixTask({ ...ok, verify: [] }).valid).toBe(false);
  });

  test("非对象 → 无效, 不抛", () => {
    expect(validateReviewFixTask(null).valid).toBe(false);
    expect(validateReviewFixTask("x").valid).toBe(false);
  });

  test("多个问题 → 多条错误", () => {
    const r = validateReviewFixTask({ phase: "x", source_finding: "", behavior_change: 1, files: [], verify: [] });
    expect(r.errors.length).toBeGreaterThan(1);
  });
});
