// scenarios-validate.test.ts — validateScenarioFile 整文件校验(标题↔文件名 + 内容打底 + 三件套)。
import { describe, expect, test } from "bun:test";
import { validateScenarioFile } from "../bin/sf-scenarios-validate.ts";

const GOOD_BLOCK = "### 正常路径\nGiven a\nWhen b\nThen c\n";

describe("validateScenarioFile", () => {
  test("标题与文件名一致 + 合格场景块 → 无错", () => {
    expect(validateScenarioFile(`# T001: 任务名\n${GOOD_BLOCK}`, "T001.md")).toEqual([]);
  });
  test("缺标题行 → 报错", () => {
    const errs = validateScenarioFile(GOOD_BLOCK, "T001.md");
    expect(errs.some((e) => e.includes("missing title"))).toBe(true);
  });
  test("标题任务号 ≠ 文件名任务号(错位粘贴)→ 报错", () => {
    const errs = validateScenarioFile(`# T002: x\n${GOOD_BLOCK}`, "T001.md");
    expect(errs.some((e) => e.includes("T002") && e.includes("T001"))).toBe(true);
  });
  test("非 Tnnn.md 约定形文件名 → 跳过标题一致性检查", () => {
    expect(validateScenarioFile(`# T009: x\n${GOOD_BLOCK}`, "notes.md")).toEqual([]);
  });
  test("既无场景块也无 Covered-by 引用(空验收)→ 报错", () => {
    const errs = validateScenarioFile("# T001: x\n只有散文\n", "T001.md");
    expect(errs.some((e) => e.includes("at least one"))).toBe(true);
  });
  test("只有 Covered-by 引用行(共享行为)→ 合法", () => {
    expect(validateScenarioFile("# T001: x\n> Covered-by: T003\n", "T001.md")).toEqual([]);
  });
  test("场景块缺 Then → 报错带块标题", () => {
    const errs = validateScenarioFile("# T001: x\n### 半截\nGiven a\nWhen b\n", "T001.md");
    expect(errs.some((e) => e.includes("半截") && e.includes("Then"))).toBe(true);
  });
});
