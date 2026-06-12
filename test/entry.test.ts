// I9 routing(DAG/roster/reconcile)+ I10 cli/sf-hook 测试。
import { describe, expect, test } from "bun:test";
import { SKILL_ROSTER, reconcileRouting } from "../lib/skill-routing.ts";
import { verdictToExit } from "../bin/sf-phase-gate.ts";
import { freezeDecision, carefulDecision } from "../lib/write-guard.ts";

// ── I9 routing ──────────────────────────────────────────────────────────
describe("I9 routing", () => {
  test("roster has 16 skills incl split + case-review + codegraph; reflect/health gone", () => {
    expect(SKILL_ROSTER).toHaveLength(16);
    expect(SKILL_ROSTER).toContain("split");
    expect(SKILL_ROSTER).toContain("case-review");
    expect(SKILL_ROSTER).toContain("codegraph");
    expect(SKILL_ROSTER).not.toContain("case");
    expect(SKILL_ROSTER).not.toContain("reflect");
    expect(SKILL_ROSTER).not.toContain("health");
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

// ── I10 write-guard ────────────────────────────────────────────────────────
describe("I10 write-guard", () => {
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
