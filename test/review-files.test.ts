/**
 * @fileoverview 评审文件名规约纯逻辑测试:解析 + 每 type 取最新。
 */
import { describe, expect, test } from "bun:test";
import { parseReviewFile, latestReviews, newReviewFile } from "../lib/review-files.ts";

describe("parseReviewFile", () => {
  test("合法名 → {type, dt, file}", () => {
    expect(parseReviewFile("plan-review-20260101-120000.md")).toEqual({
      type: "plan-review", dt: "20260101-120000", file: "plan-review-20260101-120000.md",
    });
  });
  test("autoplan(汇总)同规约", () => {
    expect(parseReviewFile("autoplan-20260102-093000.md")?.type).toBe("autoplan");
  });
  test("无时间戳的裸名 / 非评审文件 → null", () => {
    expect(parseReviewFile("plan-review.md")).toBeNull();
    expect(parseReviewFile("plan.md")).toBeNull();
    expect(parseReviewFile("scenarios.md")).toBeNull();
  });
});

describe("latestReviews(每 type 取最新)", () => {
  test("同 type 多份 → 取时间戳最大", () => {
    const names = [
      "plan-review-20260101-120000.md",
      "plan-review-20260103-080000.md", // 最新
      "plan-review-20260102-090000.md",
    ];
    const latest = latestReviews(names);
    expect(latest).toHaveLength(1);
    expect(latest[0]!.dt).toBe("20260103-080000");
  });
  test("多 type 各取各的最新,忽略非评审文件", () => {
    const names = [
      "plan-review-20260101-120000.md",
      "eng-review-20260101-130000.md",
      "autoplan-20260101-140000.md",
      "plan.md",          // 忽略
      "scenarios.md",     // 忽略
    ];
    const byType = Object.fromEntries(latestReviews(names).map((r) => [r.type, r.dt]));
    expect(byType).toEqual({
      "plan-review": "20260101-120000",
      "eng-review": "20260101-130000",
      "autoplan": "20260101-140000",
    });
  });
  test("空 → 空", () => {
    expect(latestReviews([])).toEqual([]);
  });
});

describe("newReviewFile", () => {
  test("拼 <type>-<dt>.md", () => {
    expect(newReviewFile("eng-review", "20260105-101500")).toBe("eng-review-20260105-101500.md");
  });
});
