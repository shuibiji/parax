/**
 * @fileoverview routing(roster/reconcile)+ cli 退出码 + hook 写入守卫 测试。
 */
import { describe, expect, test } from "bun:test";
import { SKILL_ROSTER, reconcileSkillRoster } from "../lib/skill-routing.ts";
import { freezeDecision, carefulDecision } from "../lib/hooks.ts";

describe("routing", () => {
  test("roster has 15 skills incl scenarios + codegraph + coding-standards; codex/split/reflect/health gone", () => {
    expect(SKILL_ROSTER).toHaveLength(15);
    expect(SKILL_ROSTER).toContain("scenarios");
    expect(SKILL_ROSTER).toContain("codegraph");
    expect(SKILL_ROSTER).toContain("coding-standards");
    expect(SKILL_ROSTER).not.toContain("codex");
    expect(SKILL_ROSTER).not.toContain("split");
    expect(SKILL_ROSTER).not.toContain("reflect");
    expect(SKILL_ROSTER).not.toContain("health");
  });
  test("reconcile: identical → ok; missing/extra reported", () => {
    expect(reconcileSkillRoster([...SKILL_ROSTER]).ok).toBe(true);
    const r = reconcileSkillRoster(["plan", "ghost"]);
    expect(r.ok).toBe(false);
    expect(r.missing).toContain("scenarios");
    expect(r.extra).toContain("ghost");
  });
});

describe("write-guard", () => {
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
