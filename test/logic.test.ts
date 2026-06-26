/**
 * @fileoverview scenario 校验纯逻辑测试:经 validateScenarioFile 覆盖块拆分 + GWT 三件套。
 */
import { describe, expect, test } from "bun:test";
import { validateScenarioFile } from "../lib/scenario-checks.ts";

/** 包成合法 scenarios.md 外壳(标题行 + 场景块平铺,不分组)。 */
function wrap(body: string): string {
  return `# Scenarios — wjq-x-20260101-100000\n${body}`;
}

describe("scenario 校验(经 validateScenarioFile)", () => {
  test("三件齐全的块 → 无错", () => {
    const errors = validateScenarioFile(wrap("### S1 title\nGiven a\nWhen b\nThen c"));
    expect(errors).toEqual([]);
  });
  test("缺 When 的块 → 报 missing When", () => {
    const errors = validateScenarioFile(wrap("### S1 title\nGiven a\nThen c"));
    expect(errors.join()).toContain("missing When");
  });
  test("正文无 `### S<n>` 块 → 报错", () => {
    expect(validateScenarioFile(wrap("some prose but no scenario blocks")).length).toBeGreaterThan(0);
  });
});
