// 共享契约纯函数测试:需求号构造 / jsonl 解析 / 门禁判决枚举 / 冻结段名集。
// 纯函数 → Then = 返回值 / 抛异常,可直接断言。
import { describe, expect, test } from "bun:test";
import { buildRequirementId, REQUIREMENT_TYPES } from "../lib/requirement-id.ts";
import {  } from "../lib/paths.ts";
import { isRequirementId } from "../lib/requirement-id.ts";
import { parseJsonlLines } from "../lib/jsonl.ts";
import { SECTION_SET } from "../lib/design-sections.ts";
import { GATE_VERDICTS } from "../bin/sf-phase-gate.ts";

// ── buildRequirementId(需求号 {USER}-{TYPE}-{YYYYMMDD}-{HHMMSS},一串通杀) ──
describe("buildRequirementId", () => {
  const base = { user: "wjq", type: "REFACTOR" as const, datetime: "20260620-143022" };

  test("all slots present → {USER}-{TYPE}-{YYYYMMDD}-{HHMMSS}", () => {
    expect(buildRequirementId(base)).toBe("wjq-REFACTOR-20260620-143022");
  });
  test("产出必过需求号闭集校验(构造器与校验器同住一个真相)", () => {
    expect(isRequirementId(buildRequirementId(base))).toBe(true);
  });
  test("TYPE 闭集 FEAT|CHANGE|REFACTOR", () => {
    expect([...REQUIREMENT_TYPES]).toEqual(["FEAT", "CHANGE", "REFACTOR"]);
    expect(() => buildRequirementId({ ...base, type: "report" as never })).toThrow(RangeError);
  });
  test("datetime 强制 YYYYMMDD-HHMMSS(全局时间规约)", () => {
    expect(() => buildRequirementId({ ...base, datetime: "20260605T001500" })).toThrow(/datetime/);
    expect(() => buildRequirementId({ ...base, datetime: "20260620" })).toThrow(/datetime/);
  });
  test("USER 槽消毒:内部 -/空白/斜杠 → _;空/全非法 → anon;槽内无 -", () => {
    expect(buildRequirementId({ ...base, user: "w-jq" })).toBe("w_jq-REFACTOR-20260620-143022");
    expect(buildRequirementId({ ...base, user: "a b/c" })).toBe("a_b_c-REFACTOR-20260620-143022");
    expect(buildRequirementId({ ...base, user: "" })).toBe("anon-REFACTOR-20260620-143022");
  });
});

// ── parseJsonlLines (malformed line skipped) ──────────────────────
describe("parseJsonlLines", () => {
  test("empty content → empty", () => {
    expect(parseJsonlLines("")).toEqual({ records: [], warnings: [] });
  });
  test("malformed line skipped, rest returned, warning names the line", () => {
    const r = parseJsonlLines('{"a":1}\n{not valid\n{"b":2}');
    expect(r.records).toEqual([{ a: 1 }, { b: 2 }]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain("2");
  });
});

// ── gate verdict enum ──────────────────────────────────────────────
describe("gate verdict", () => {
  test("verdict set is exactly {PASS, FAIL}", () => {
    expect([...GATE_VERDICTS].sort()).toEqual(["FAIL", "PASS"]);
  });
});

// ── 冻结段名集:plan 专属,无下游回填段 ──────────────────────────────
describe("sections", () => {
  test("回填段(Implementation Notes / Code Review / Retrospective)不在集内", () => {
    expect(SECTION_SET.has("## Implementation Notes")).toBe(false);
    expect(SECTION_SET.has("## Code Review")).toBe(false);
    expect(SECTION_SET.has("## Retrospective")).toBe(false);
  });
  test("Problem & Direction 在集内(目标融入此段,无独立验收章节)", () => {
    expect(SECTION_SET.has("## Problem & Direction")).toBe(true);
    expect(SECTION_SET.has("## Success Criteria")).toBe(false);
    expect(SECTION_SET.has("## Goals & Non-goals")).toBe(false);
  });
});
