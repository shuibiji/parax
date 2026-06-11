// 共享契约纯函数测试:产物命名 / jsonl 解析 / 门禁判决枚举 / 冻结段名集。
// 纯函数 → Then = 返回值 / 抛异常,可直接断言。
import { describe, expect, test } from "bun:test";
import { buildArtifactName, ARTIFACT_TYPES } from "../lib/artifact-name.ts";
import { parseJsonlLines } from "../lib/jsonl.ts";
import { GATE_VERDICTS, SECTION_SET } from "../lib/sections.ts";

// ── buildArtifactName(统一命名 {user}-{branch}-{type}-{datetime}{ext}) ──
describe("buildArtifactName", () => {
  const base = { datetime: "20260605T001500", user: "wjq", branch: "main", type: "design-docs" as const };

  test("all slots present → {user}-{branch}-{type}-{datetime}.md", () => {
    expect(buildArtifactName(base)).toBe("wjq-main-design-docs-20260605T001500.md");
  });
  test("user-branch-type-datetime order, type may contain dashes", () => {
    const name = buildArtifactName(base).replace(/\.md$/, "");
    expect(name.startsWith("wjq-main-")).toBe(true);
    expect(name.endsWith("-20260605T001500")).toBe(true);
  });
  test("empty user → anon;empty branch → nobranch", () => {
    expect(buildArtifactName({ ...base, user: "" })).toBe("anon-main-design-docs-20260605T001500.md");
    expect(buildArtifactName({ ...base, branch: "" })).toBe("wjq-nobranch-design-docs-20260605T001500.md");
  });
  test("类型闭集只剩 md 产物(per-phase task 的 jsonl 类型已随任务层废弃)", () => {
    expect([...ARTIFACT_TYPES]).toEqual(["design-docs", "case-scenarios"]);
    expect(buildArtifactName({ ...base, type: "case-scenarios" })).toContain(".md");
  });
  test("illegal type(含已废弃的 implement-tasks)→ throws RangeError mentioning type", () => {
    expect(() => buildArtifactName({ ...base, type: "report" as never })).toThrow(RangeError);
    expect(() => buildArtifactName({ ...base, type: "implement-tasks" as never })).toThrow(/type/);
  });
  test("internal dash → underscore, no --", () => {
    const name = buildArtifactName({ ...base, branch: "feat-login-rate-limit" });
    expect(name).toContain("feat_login_rate_limit");
    expect(name).not.toContain("--");
  });
  test("slash and space → underscore;underscore allowed", () => {
    expect(buildArtifactName({ ...base, branch: "feature/new login" })).toContain("feature_new_login");
    expect(buildArtifactName({ ...base, user: "ada_lovelace" })).toContain("ada_lovelace");
  });
  test("never trailing dash, never --", () => {
    const name = buildArtifactName({ ...base, user: "", branch: "" }).replace(/\.(md|jsonl)$/, "");
    expect(name.endsWith("-")).toBe(false);
    expect(name).not.toContain("--");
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
