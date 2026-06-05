// I9 routing(DAG/roster/reconcile)+ I10 cli/hook-cli 测试。
import { describe, expect, test } from "bun:test";
import { SKILL_ROSTER, PIPELINE, DISPATCH, BACKWARD_EDGES, reconcileRouting } from "../src/routing.ts";
import { verdictToExit } from "../src/bin/sf-gate.ts";
import { freezeDecision, carefulDecision } from "../src/hook-cli.ts";

// ── I9 routing ──────────────────────────────────────────────────────────
describe("I9 routing", () => {
  test("roster has 15 skills incl case-review (not bare case)", () => {
    expect(SKILL_ROSTER).toHaveLength(15);
    expect(SKILL_ROSTER).toContain("case-review");
    expect(SKILL_ROSTER).not.toContain("case");
  });
  test("pipeline: code path autoplan→implement; noncode autoplan→reflect", () => {
    expect(PIPELINE.find((e) => e.from === "autoplan" && e.when === "code")!.to).toBe("implement");
    expect(PIPELINE.find((e) => e.from === "autoplan" && e.when === "noncode")!.to).toBe("reflect");
  });
  test("dispatch: tech-review/case-review only when code", () => {
    const d = DISPATCH.autoplan!;
    expect(d.find((x) => x.skill === "plan-review")!.when).toBe("always");
    expect(d.find((x) => x.skill === "tech-review")!.when).toBe("code");
    expect(d.find((x) => x.skill === "case-review")!.when).toBe("code");
  });
  test("backward edges declared (review→implement, review→autoplan)", () => {
    expect(BACKWARD_EDGES.map((e) => `${e.from}->${e.to}`)).toEqual(
      expect.arrayContaining(["review->implement", "review->autoplan"]),
    );
  });
  test("reconcile: identical → ok; missing/extra reported", () => {
    expect(reconcileRouting([...SKILL_ROSTER]).ok).toBe(true);
    const r = reconcileRouting(["plan", "ghost"]);
    expect(r.ok).toBe(false);
    expect(r.missing).toContain("case-review");
    expect(r.extra).toContain("ghost");
  });
});

// ── I10 cli ─────────────────────────────────────────────────────────────
describe("I10 cli verdictToExit", () => {
  test("PASS→0, FAIL→1 (SC-9)", () => {
    expect(verdictToExit("PASS")).toBe(0);
    expect(verdictToExit("FAIL")).toBe(1);
  });
});

// ── I10 hook-cli ────────────────────────────────────────────────────────
describe("I10 hook-cli", () => {
  test("freeze: outside boundary → deny; inside → {}", () => {
    const deny = freezeDecision("/p/src", "/p/other.ts");
    expect((deny as any).permissionDecision).toBe("deny");
    expect(freezeDecision("/p/src", "/p/src/a.ts")).toEqual({});
  });
  test("careful: destructive → ask; benign → {}", () => {
    expect((carefulDecision("git push --force") as any).permissionDecision).toBe("ask");
    expect(carefulDecision("ls")).toEqual({});
  });
});
