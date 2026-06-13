// 共享契约纯函数测试:需求号构造 / jsonl 解析 / 门禁判决枚举 / 冻结段名集。
// 纯函数 → Then = 返回值 / 抛异常,可直接断言。
import { describe, expect, test } from "bun:test";
import { buildRequirementId, REQUIREMENT_TYPES } from "../lib/requirement.ts";
import {  } from "../lib/paths.ts";
import { isRequirementId } from "../lib/requirement.ts";
import { parseJsonlLines } from "../lib/jsonl.ts";
import { parseAutoplanVerdict, parseReviewVerdict, parseFullVerify } from "../lib/machine-lines.ts";
import { SECTION_SET } from "../bin/sf-design-validate.ts";
import { GATE_VERDICTS } from "../bin/sf-phase-gate.ts";

// ── buildRequirementId(需求号 {USER}-{TYPE}-{BRANCH}-{YYYYMMDD}-{HHMMSS},一串通杀) ──
describe("buildRequirementId", () => {
  const base = { user: "wjq", type: "refactor" as const, branch: "async-export", datetime: "20260620-143022" };

  test("全槽在场 → {USER}-{TYPE}-{BRANCH}-{YYYYMMDD}-{HHMMSS}", () => {
    expect(buildRequirementId(base)).toBe("wjq-refactor-async-export-20260620-143022");
  });
  test("产出必过需求号闭集校验(构造器与校验器同住一个真相)", () => {
    expect(isRequirementId(buildRequirementId(base))).toBe(true);
  });
  test("TYPE 闭集 feature|refactor|fix", () => {
    expect([...REQUIREMENT_TYPES]).toEqual(["feature", "refactor", "fix"]);
    expect(() => buildRequirementId({ ...base, type: "report" as never })).toThrow(RangeError);
  });
  test("branch 必填(缺或格式非法→拒)", () => {
    expect(() => buildRequirementId({ ...base, branch: "" })).toThrow(/branch/);
    expect(() => buildRequirementId({ ...base, branch: "Bad Branch" })).toThrow(/branch/);
  });
  test("datetime 强制 YYYYMMDD-HHMMSS(全局时间规约)", () => {
    expect(() => buildRequirementId({ ...base, datetime: "20260605T001500" })).toThrow(/datetime/);
    expect(() => buildRequirementId({ ...base, datetime: "20260620" })).toThrow(/datetime/);
  });
  test("USER 槽消毒:内部 -/空白/斜杠 → _;空/全非法 → anon;全小写", () => {
    expect(buildRequirementId({ ...base, user: "w-jq" })).toBe("w_jq-refactor-async-export-20260620-143022");
    expect(buildRequirementId({ ...base, user: "a b/c" })).toBe("a_b_c-refactor-async-export-20260620-143022");
    expect(buildRequirementId({ ...base, user: "" })).toBe("anon-refactor-async-export-20260620-143022");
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
  test("Problem Statement 在集内(目标融入此段,验收归 scenarios 无独立段)", () => {
    expect(SECTION_SET.has("## Problem Statement")).toBe(true);
    expect(SECTION_SET.has("## Success Criteria")).toBe(false);
    expect(SECTION_SET.has("## Goals & Non-goals")).toBe(false);
  });
});

// ── 机器行解析纪律:剥围栏 + 恰好一条(0 条/冲突多条 → null,fail-closed) ──
describe("machine-lines fence & uniqueness", () => {
  test("正常单条判决 → 解析", () => {
    expect(parseAutoplanVerdict("# A\n\nVerdict: PASS\n")).toBe("PASS");
    expect(parseReviewVerdict("# R\nVerdict: APPROVE\n")).toBe("APPROVE");
    expect(parseFullVerify("Full-Verify: bun test\n")).toBe("bun test");
  });
  test("围栏里的判决行是引文,不进判据", () => {
    expect(parseAutoplanVerdict("```\nVerdict: PASS\n```\nno real verdict")).toBeNull();
    expect(parseAutoplanVerdict("```\nVerdict: PASS\n```\nVerdict: FAIL\n")).toBe("FAIL");
  });
  test("冲突多条 → null(不取首条,fail-closed)", () => {
    expect(parseAutoplanVerdict("Verdict: PASS\nx\nVerdict: FAIL\n")).toBeNull();
    expect(parseReviewVerdict("Verdict: APPROVE\nVerdict: BLOCKED\n")).toBeNull();
  });
});
