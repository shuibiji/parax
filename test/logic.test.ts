/**
 * @fileoverview scenario 校验纯逻辑测试:经 validateScenarioFile 覆盖块拆分 + GWT 三件套。
 */
import { describe, expect, test } from "bun:test";
import { validateScenarioFile } from "../lib/scenarios.ts";

/** 包成合法 scenarios.md 外壳(标题 + 四段),把待测块放进 Happy Path。 */
function wrap(happyPathBody: string): string {
  return `# Scenarios — wjq-feature-x-20260101-100000
## Happy Path
${happyPathBody}
## Boundary
none
## Failure
none
## Invalid Input
none
`;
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
  test("段写 none → 合法(该段无场景)", () => {
    expect(validateScenarioFile(wrap("none"))).toEqual([]);
  });
});
