/**
 * @fileoverview 共享契约纯函数测试:需求号构造 / jsonl 解析 / 门禁判决枚举 / 冻结段名集。
 * 纯函数 → Then = 返回值 / 抛异常,可直接断言。
 */
import { describe, expect, test } from "bun:test";
import { buildRequirementId, REQUIREMENT_TYPES, getLatestRequirementId } from "../lib/requirement.ts";
import { analyzeDiff } from "../lib/diff-scope.ts";
import {  } from "../lib/paths.ts";
import { isRequirementId } from "../lib/requirement.ts";
import { parseJsonlLines } from "../lib/jsonl.ts";
import { parseReviewVerdict } from "../lib/review.ts";
import { SECTION_SET } from "../bin/plan.ts";
import { GATE_VERDICTS } from "../bin/phase-gate.ts";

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

// ── getLatestRequirementId(取 datetime 最新的需求夹,无状态定位)──────
describe("getLatestRequirementId", () => {
  test("空 → null", () => {
    expect(getLatestRequirementId([])).toBeNull();
  });
  test("剔除非法夹名,只认合法需求号", () => {
    expect(getLatestRequirementId(["learnings.jsonl", "random", "wjq-feature-a-20260101-100000"]))
      .toBe("wjq-feature-a-20260101-100000");
  });
  test("多个 → 取末段 datetime 最新(跨不同 branch 也按时间,不按名字序)", () => {
    const got = getLatestRequirementId([
      "wjq-feature-zzz-20260101-100000",
      "wjq-fix-aaa-20260103-090000",
      "wjq-refactor-mmm-20260102-235959",
    ]);
    expect(got).toBe("wjq-fix-aaa-20260103-090000");
  });
});

// ── analyzeDiff(从 diff 文件清单析出 stack + scope) ─────────────────
describe("analyzeDiff", () => {
  test("空 diff → 空 stack 空 scope", () => {
    const r = analyzeDiff([], [], [], 0);
    expect(r.stacks).toEqual([]);
    expect(r.scopes).toEqual([]);
  });
  test("package.json+前端文件 → node+frontend", () => {
    const r = analyzeDiff(
      ["src/App.tsx", "src/components/Header.tsx"],
      ["package.json", "README.md"],
      [], 120,
    );
    expect(r.stacks).toContain("node");
    expect(r.scopes).toContain("frontend");
    expect(r.diffLines).toBe(120);
  });
  test("go.mod+后端文件 → go+backend", () => {
    const r = analyzeDiff(
      ["internal/handler/user.go", "internal/service/auth.go"],
      ["go.mod", "go.sum", "README.md"],
      [], 85,
    );
    expect(r.stacks).toContain("go");
    expect(r.scopes).toContain("backend");
    expect(r.scopes).toContain("auth");
  });
  test("全项目源码后缀兜底(根无构建文件,靠 projectFiles 推 stack)", () => {
    const r = analyzeDiff(
      ["src/main.go", "cmd/root.go"],
      [],                                   // 根无任何构建文件
      ["src/main.go", "cmd/root.go", "go.mod", "go.sum"],
      60,
    );
    expect(r.stacks).toContain("go");
  });
  test("auth 文件名 + 后端后缀(非前端) → auth+backend", () => {
    const r = analyzeDiff(["src/handler/auth.ts"], ["package.json"], [], 30);
    expect(r.scopes).toContain("auth");
    expect(r.scopes).toContain("backend");
  });
  test("migration SQL + 测试文件 → db+tests", () => {
    const r = analyzeDiff(
      ["migrations/001_init.sql", "src/__tests__/auth.test.ts"],
      ["package.json"], [], 200,
    );
    expect(r.scopes).toContain("db");
    expect(r.scopes).toContain("tests");
    expect(r.diffLines).toBe(200);
  });
  test("proto 文件 → api scope", () => {
    const r = analyzeDiff(["api/hello.proto"], ["go.mod"], [], 10);
    expect(r.scopes).toContain("api");
  });
  test("testFw:根有 jest.config → 检测到 jest", () => {
    const r = analyzeDiff(["src/app.ts"], ["package.json","jest.config.ts"], [], 5);
    expect(r.testFw).toContain("jest");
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
    expect(parseReviewVerdict("# A\n\nVerdict: PASS\n")).toBe("PASS");
  });
  test("围栏里的判决行是引文,不进判据", () => {
    expect(parseReviewVerdict("```\nVerdict: PASS\n```\nno real verdict")).toBeNull();
    expect(parseReviewVerdict("```\nVerdict: PASS\n```\nVerdict: FAIL\n")).toBe("FAIL");
  });
  test("冲突多条 → null(不取首条,fail-closed)", () => {
    expect(parseReviewVerdict("Verdict: PASS\nx\nVerdict: FAIL\n")).toBeNull();
  });
});
