// diff-scope / paths / routing 的场景测试(SC-17 / SC-5 / SC-6 / SC-12)。
import { describe, expect, test } from "bun:test";
import { diffScope } from "../src/diff-scope.ts";
import { configPath, profilePath } from "../src/paths.ts";
import { phaseToSkill, routingBlock } from "../src/routing.ts";

// ── SC-17 diffScope ─────────────────────────────────────────────────────
describe("SC-17 diffScope", () => {
  test("S17.1 .tsx → frontend", () => expect(diffScope(["src/ui/Button.tsx"]).frontend).toBe(true));
  test("S17.2 .sql → migrations", () => expect(diffScope(["db/migrate/0007_add_index.sql"]).migrations).toBe(true));
  test("S17.3 .test.ts → tests", () => expect(diffScope(["src/contracts.test.ts"]).tests).toBe(true));
  test("S17.4 empty → all false", () => {
    const s = diffScope([]);
    expect(Object.values(s).every((v) => v === false)).toBe(true);
  });
});

// ── SC-5 paths ──────────────────────────────────────────────────────────
describe("SC-5 paths", () => {
  test("S5.1 config is global (not under projects/)", () => {
    const p = configPath();
    expect(p.startsWith("~/.strictest-father/config")).toBe(true);
    expect(p).not.toContain("/projects/");
  });
  test("S5.2 profile is per-project", () => {
    expect(profilePath("skills-strictest-father")).toBe(
      "~/.strictest-father/projects/skills-strictest-father/profile.jsonl",
    );
  });
});

// ── SC-6 / SC-12 routing ────────────────────────────────────────────────
describe("SC-6/SC-12 routing", () => {
  test("S6.1 case phase maps to case-review skill", () => expect(phaseToSkill("case")).toBe("case-review"));
  test("S12.1 routing block lists case-review, not bare case", () => {
    const block = routingBlock();
    expect(block).toContain("/case-review");
    expect(block).not.toMatch(/invoke \/case$/m); // 没有裸 /case 行
  });
});
