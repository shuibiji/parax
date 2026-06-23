/**
 * @fileoverview scenarios.md 校验(不分组,平铺 `### S<n>`,每块 Given/When/Then 三件齐全)。
 */
import { describe, expect, test } from "bun:test";
import { validateScenarioFile } from "../bin/scenarios.ts";

const S1 = "### S1: happy path\nGiven a\nWhen b\nThen c\n";
const S2 = "### S2: sad path\nGiven x\nWhen y\nThen z\n";
const VALID = `# Scenarios — wjq-login-20260613-101500\n${S1}\n${S2}`;

describe("validateScenarioFile (不分组,平铺)", () => {
  test("合法文档(标题 + 若干 `### S<n>` 块且 GWT 齐全)→ 无错", () => {
    expect(validateScenarioFile(VALID)).toEqual([]);
  });
  test("缺标题行 → 报错", () => {
    const errs = validateScenarioFile(S1);
    expect(errs.some((e) => e.includes("title"))).toBe(true);
  });
  test("无 `### S<n>` 块 → 报错", () => {
    const errs = validateScenarioFile("# Scenarios — x\nsome prose\nno blocks\n");
    expect(errs.some((e) => e.includes("no scenario blocks"))).toBe(true);
  });
  test("场景块缺 Then → 报错带块标题", () => {
    const errs = validateScenarioFile("# Scenarios — x\n### S1: half\nGiven a\nWhen b\n");
    expect(errs.some((e) => e.includes("half") && e.includes("Then"))).toBe(true);
  });
  test("多条场景都能检出(不因第一条报错就跳过第二条)", () => {
    // S1 缺 When+Then(2 errs), S2 缺 Given(1 err) → 共 3 条 missing
    const body = `# Scenarios — x\n### S1: bad\nGiven a\n### S2: also bad\nWhen b\nThen c\n`;
    const errs = validateScenarioFile(body);
    expect(errs.filter((e) => e.includes("missing"))).toHaveLength(3);
  });
});
