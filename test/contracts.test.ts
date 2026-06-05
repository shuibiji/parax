// contracts.ts 的 BDD 场景测试。每个 test 对应 main-468136-scenarios 的一个场景(标 SC/Sx.y)。
// 纯函数 → Then = 返回值 / 抛异常,可直接断言。
import { describe, expect, test } from "bun:test";
import {
  buildArtifactName,
  parseRefs,
  tracesCoverage,
  countPremises,
  parseJsonlLines,
  GATE_VERDICTS,
  gateVerdict,
  hasSection,
  SECTION_SET,
  REQUIRED_SECTIONS,
  TASK_PHASES,
  dedupTasks,
  failPrompt,
} from "../src/contracts.ts";

// ── SC-3 buildArtifactName ──────────────────────────────────────────────
describe("SC-3 buildArtifactName", () => {
  const base = { datetime: "20260605T001500", pid: "468136", user: "wjq", branch: "main", type: "design" as const };

  test("S3.1 all slots present → type-last name", () => {
    expect(buildArtifactName(base)).toBe("20260605T001500-468136-wjq-main-design.md");
  });
  test("S3.2 datetime has no internal dash → splits into exactly 5 fields", () => {
    const name = buildArtifactName(base).replace(/\.md$/, "");
    expect(name.split("-")).toHaveLength(5);
  });
  test("S3.3 empty user → anon", () => {
    expect(buildArtifactName({ ...base, user: "", type: "scenarios" })).toBe("20260605T001500-468136-anon-main-scenarios.md");
  });
  test("S3.4 empty branch → nobranch", () => {
    expect(buildArtifactName({ ...base, branch: "" })).toBe("20260605T001500-468136-wjq-nobranch-design.md");
  });
  test("S3.5 missing pid → nopid", () => {
    expect(buildArtifactName({ ...base, pid: "" })).toBe("20260605T001500-nopid-wjq-main-design.md");
  });
  test("S3.6 illegal type → throws RangeError mentioning type", () => {
    expect(() => buildArtifactName({ ...base, type: "report" as any })).toThrow(RangeError);
    expect(() => buildArtifactName({ ...base, type: "report" as any })).toThrow(/type/);
  });
  test("S3.7 internal dash → underscore, no --", () => {
    const name = buildArtifactName({ ...base, branch: "feat-login-rate-limit" });
    expect(name).toContain("feat_login_rate_limit");
    expect(name).not.toContain("--");
  });
  test("S3.8 slash and space → underscore", () => {
    expect(buildArtifactName({ ...base, branch: "feature/new login" })).toContain("feature_new_login");
  });
  test("S3.9 underscore is allowed output", () => {
    expect(buildArtifactName({ ...base, user: "ada_lovelace" })).toContain("ada_lovelace");
  });
  test("S3.10 never trailing dash, never --", () => {
    const name = buildArtifactName({ ...base, user: "", branch: "" }).replace(/\.md$/, "");
    expect(name.endsWith("-")).toBe(false);
    expect(name).not.toContain("--");
  });
});

// ── SC-2 parseRefs (anchored) ───────────────────────────────────────────
describe("SC-2 parseRefs", () => {
  test("S2.1 single SC", () => expect(parseRefs("covered by SC-1 here")).toEqual(["SC-1"]));
  test("S2.2 CN ref", () => expect(parseRefs("constraint CN-2 applies")).toEqual(["CN-2"]));
  test("S2.3 SC-1 does NOT match inside SC-10", () => {
    const r = parseRefs("see SC-10 only");
    expect(r).toEqual(["SC-10"]);
    expect(r).not.toContain("SC-1");
  });
  test("S2.4 no match inside a word (DISC-1)", () => expect(parseRefs("DISC-1 is unrelated")).toEqual([]));
  test("S2.5 multiple refs in a Traces row", () => expect(parseRefs("| Traces | SC-1 | CN-1 |")).toEqual(["SC-1", "CN-1"]));
});

// ── SC-4 coverage counts only Traces rows, same regex ───────────────────
describe("SC-4 tracesCoverage", () => {
  test("S4.1 prose mention of SC-1 not counted; Traces row SC-2 counted", () => {
    const text = "SC-1 matters in prose.\n\n### S\n| Traces | SC-2 |\n";
    const cov = tracesCoverage(["SC-1", "SC-2"], text);
    expect(cov.uncovered).toContain("SC-1");
    expect(cov.covered).toContain("SC-2");
  });
  test("S4.2 a Traces row covers its SC", () => {
    expect(tracesCoverage(["SC-3"], "| Traces | SC-3 |").covered).toContain("SC-3");
  });
  test("S4.3 SC-1 row does not cover SC-10", () => {
    expect(tracesCoverage(["SC-10"], "| Traces | SC-1 |").uncovered).toContain("SC-10");
  });
});

// ── SC-11 countPremises ─────────────────────────────────────────────────
describe("SC-11 countPremises", () => {
  test("S11.1 counts only within ## Premises, not Approach Assessment", () => {
    const doc = "## Premises\n- ✅ confirmed a\n- ✅ confirmed b\n\n## Approach Assessment\n- ✅ confirmed c\n";
    expect(countPremises(doc)).toEqual({ confirmed: 2, revised: 0, rejected: 0, total: 2 });
  });
  test("S11.2 counts revised and rejected", () => {
    const doc = "## Premises\n- ✅ confirmed\n- ⚠️ revised\n- ❌ rejected\n## Next\n";
    expect(countPremises(doc)).toEqual({ confirmed: 1, revised: 1, rejected: 1, total: 3 });
  });
  test("S11.3 empty Premises → total 0", () => {
    expect(countPremises("## Premises\n\n## Next\n")).toEqual({ confirmed: 0, revised: 0, rejected: 0, total: 0 });
  });
});

// ── SC-10 parseJsonlLines (malformed line skipped) ──────────────────────
describe("SC-10 parseJsonlLines", () => {
  test("S10.2 empty content → empty", () => {
    expect(parseJsonlLines("")).toEqual({ records: [], warnings: [] });
  });
  test("S10.3 malformed line skipped, rest returned, warning names the line", () => {
    const r = parseJsonlLines('{"a":1}\n{not valid\n{"b":2}');
    expect(r.records).toEqual([{ a: 1 }, { b: 2 }]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain("2");
  });
  // S10.1 (missing file → []) is fs-bound → store.ts (I1), tested there.
});

// ── SC-9 gate verdict enum ──────────────────────────────────────────────
describe("SC-9 gate verdict", () => {
  test("S9.1 prereq present → PASS", () => {
    expect(gateVerdict(hasSection("...\n## Implementation Notes\n...", "## Implementation Notes"))).toBe("PASS");
  });
  test("S9.2 missing prereq → FAIL", () => {
    expect(gateVerdict(hasSection("no notes here", "## Implementation Notes"))).toBe("FAIL");
  });
  test("S9.3 verdict set is exactly {PASS, FAIL}", () => {
    expect([...GATE_VERDICTS].sort()).toEqual(["FAIL", "PASS"]);
  });
});

// ── SC-14 FAIL → prompt mapping ─────────────────────────────────────────
describe("SC-14 failPrompt", () => {
  test("S14.1 missing design doc → /plan", () => expect(failPrompt("design-doc")).toContain("/plan"));
  test("S14.2 reviewed but no scenarios → /autoplan", () => expect(failPrompt("scenarios")).toContain("/autoplan"));
});

// ── SC-1 section set + required matrix ──────────────────────────────────
describe("SC-1 sections", () => {
  test("S1.1 implement gate required sections", () => {
    expect(REQUIRED_SECTIONS.implement).toEqual(
      expect.arrayContaining(["## Approach Assessment", "## Scenarios"]),
    );
  });
  test("S1.2 Review Audit Trail not in set", () => expect(SECTION_SET.has("## Review Audit Trail")).toBe(false));
  test("S1.3 Decision Audit Trail in set", () => expect(SECTION_SET.has("## Decision Audit Trail")).toBe(true));
});

// ── SC-8 tasks dedup + phase ────────────────────────────────────────────
describe("SC-8 tasks", () => {
  test("S8.1 dedup by id keeps the later record", () => {
    const out = dedupTasks([
      { id: "T1", title: "old" },
      { id: "T1", title: "new" },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]!.title).toBe("new");
  });
  test("S8.2 review-fix is a valid phase", () => expect(TASK_PHASES).toContain("review-fix"));
});
