// I4 gates + I5 scenario/traceability + I6 tasks 测试。
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { caseReviewGate, implementGate, reviewGate, reflectGate } from "../src/bin/sf-gate.ts";
import { extractScenarios, validateScenario } from "../src/bin/sf-scenario-validate.ts";
import { declaredIds, coverageReport } from "../src/bin/sf-coverage.ts";
import { isValidPhase, aggregate, aggregateFromFiles } from "../src/bin/sf-tasks-aggregate.ts";
import { appendJsonl } from "../src/store.ts";

// ── I4 gates ────────────────────────────────────────────────────────────
describe("I4 gates", () => {
  test("caseReview: approved → PASS / unreviewed → FAIL /autoplan", () => {
    expect(caseReviewGate("## Approach Assessment\nx").verdict).toBe("PASS");
    const f = caseReviewGate("nothing");
    expect(f.verdict).toBe("FAIL");
    expect(f.prompt).toContain("/autoplan");
  });
  test("implement code=true needs scenarios", () => {
    const doc = "## Approach Assessment\nx";
    expect(implementGate(doc, true).verdict).toBe("FAIL");
    expect(implementGate(doc, true).prompt).toContain("场景");
    expect(implementGate(doc + "\n## Scenarios\ns", true).verdict).toBe("PASS");
    expect(implementGate(doc, false).verdict).toBe("PASS"); // 非代码不要场景
  });
  test("review needs Implementation Notes", () => {
    expect(reviewGate("## Implementation Notes\nx").verdict).toBe("PASS");
    expect(reviewGate("x").prompt).toContain("/implement");
  });
  test("reflect conditional: code→Code Review / noncode→Approach Assessment", () => {
    expect(reflectGate("## Code Review\nx", true).verdict).toBe("PASS");
    expect(reflectGate("x", true).prompt).toContain("/review");
    expect(reflectGate("## Approach Assessment\nx", false).verdict).toBe("PASS");
  });
});

// ── I5 scenario ─────────────────────────────────────────────────────────
describe("I5 scenario", () => {
  const text = `### S1 title
Given a
When b
Then c
| Traces | SC-1 |

### S2 title
Given d
Then e
| Traces | SC-2 | CN-1 |
`;
  test("extractScenarios → 2 blocks with traces", () => {
    const b = extractScenarios(text);
    expect(b).toHaveLength(2);
    expect(b[0]!.traces).toEqual(["SC-1"]);
    expect(b[1]!.traces).toEqual(["SC-2", "CN-1"]);
  });
  test("validateScenario flags missing When", () => {
    const b = extractScenarios(text);
    expect(validateScenario(b[0]!).ok).toBe(true);
    expect(validateScenario(b[1]!).ok).toBe(false); // S2 缺 When
    expect(validateScenario(b[1]!).errors.join()).toContain("missing When");
  });
});

// ── I5 traceability ─────────────────────────────────────────────────────
describe("I5 traceability", () => {
  const doc = `## Success Criteria
- SC-1: a
- SC-2: b

## Constraints
- CN-1: c

## Dependencies
`;
  test("declaredIds from SC + Constraints sections", () => {
    expect(declaredIds(doc)).toEqual(["SC-1", "SC-2", "CN-1"]);
  });
  test("coverageReport: only Traces rows count", () => {
    const scenarios = "SC-2 in prose\n| Traces | SC-1 |";
    const cov = coverageReport(doc, scenarios);
    expect(cov.covered).toContain("SC-1");
    expect(cov.uncovered).toEqual(expect.arrayContaining(["SC-2", "CN-1"]));
  });
});

// ── I6 tasks ────────────────────────────────────────────────────────────
describe("I6 tasks", () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "sf-tasks-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("isValidPhase", () => {
    expect(isValidPhase("review-fix")).toBe(true);
    expect(isValidPhase("bogus")).toBe(false);
  });
  test("aggregate dedup by id (later wins)", () => {
    const out = aggregate([{ id: "T1", title: "old" }, { id: "T2", title: "x" }, { id: "T1", title: "new" }]);
    expect(out).toHaveLength(2);
    expect(out.find((t) => t.id === "T1")!.title).toBe("new");
  });
  test("aggregateFromFiles: later file overrides same id", () => {
    const a = join(dir, "tasks-tech-review-1.jsonl");
    const b = join(dir, "tasks-review-fix-1.jsonl");
    appendJsonl(a, { id: "T1", title: "from-tech" });
    appendJsonl(b, { id: "T1", title: "from-fix" });
    appendJsonl(b, { id: "T2", title: "extra" });
    const out = aggregateFromFiles([a, b]);
    expect(out).toHaveLength(2);
    expect(out.find((t) => t.id === "T1")!.title).toBe("from-fix");
  });
});
