/**
 * @fileoverview 需求级 scenarios.md 校验(4 段 + Given/When/Then)。
 */
import { describe, expect, test } from "bun:test";
import { validateScenarioFile } from "../bin/sf-scenarios-validate.ts";

const GOOD_BLOCK = "### S1: 正常路径\nGiven a\nWhen b\nThen c\n";
const FULL_BODY = `# Scenarios — wjq-feature-login-20260613-101500

## Happy Path
${GOOD_BLOCK}

## Boundary
none

## Failure
none

## Invalid Input
none
`;

describe("validateScenarioFile (新格式:需求级,4 段)", () => {
  test("合法文档(4 段全在,Happy Path 有块,其余写 none)→ 无错", () => {
    expect(validateScenarioFile(FULL_BODY, "scenarios.md")).toEqual([]);
  });
  test("缺标题行 → 报错", () => {
    const errs = validateScenarioFile("## Happy Path\n" + GOOD_BLOCK, "scenarios.md");
    expect(errs.some((e) => e.includes("missing") && e.includes("title"))).toBe(true);
  });
  test("缺必段(无 Boundary)→ 报错", () => {
    const body = FULL_BODY.replace("## Boundary\nnone\n", "");
    const errs = validateScenarioFile(body, "scenarios.md");
    expect(errs.some((e) => e.includes("Boundary"))).toBe(true);
  });
  test("段空着(既无块也没写 none)→ 报错", () => {
    const body = FULL_BODY.replace("## Boundary\nnone\n", "## Boundary\n\n");
    const errs = validateScenarioFile(body, "scenarios.md");
    expect(errs.some((e) => e.includes("Boundary") && e.includes("empty"))).toBe(true);
  });
  test("段写了 none → 合法", () => {
    // already in FULL_BODY: Boundary / Failure / Invalid Input = "none"
    expect(validateScenarioFile(FULL_BODY, "scenarios.md")).toEqual([]);
  });
  test("场景块缺 Then → 报错带块标题", () => {
    const body = FULL_BODY.replace(GOOD_BLOCK, "### S1: 半截\nGiven a\nWhen b\n");
    const errs = validateScenarioFile(body, "scenarios.md");
    expect(errs.some((e) => e.includes("半截") && e.includes("Then"))).toBe(true);
  });
});
