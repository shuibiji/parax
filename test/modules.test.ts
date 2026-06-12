// diff-scope / paths / routing 的场景测试(SC-17 / SC-5 / SC-6 / SC-12)。
import { describe, expect, test } from "bun:test";
import { diffAreas } from "../bin/sf-diff-areas.ts";
import { tasksPath } from "../lib/requirement.ts";
import { ROUTING_PHASES, routingBlock } from "../lib/skill-routing.ts";

// ── SC-17 diffAreas ─────────────────────────────────────────────────────
describe("SC-17 diffAreas", () => {
  test("S17.1 .tsx → frontend", () => expect(diffAreas(["src/ui/Button.tsx"]).frontend).toBe(true));
  test("S17.2 .sql → migrations", () => expect(diffAreas(["db/migrate/0007_add_index.sql"]).migrations).toBe(true));
  test("S17.3 .test.ts → tests", () => expect(diffAreas(["src/contracts.test.ts"]).tests).toBe(true));
  test("S17.4 empty → all false", () => {
    const s = diffAreas([]);
    expect(Object.values(s).every((v) => v === false)).toBe(true);
  });
});

// ── SC-5 paths ──────────────────────────────────────────────────────────
describe("SC-5 paths", () => {
  test("S5.2 ledger lives inside the requirement folder", () => {
    expect(tasksPath("skills-strictest-father", "wjq-REFACTOR-20260620-143022")).toBe(
      "~/.strictest-father/projects/skills-strictest-father/wjq-REFACTOR-20260620-143022/tasks.jsonl",
    );
  });
});

// ── SC-6 / SC-12 routing ────────────────────────────────────────────────
describe("SC-6/SC-12 routing", () => {
  test("S6.1 scenarios is a user-facing routing phase, not bare 'case'", () => {
    expect(ROUTING_PHASES).toContain("scenarios");
    expect(ROUTING_PHASES).not.toContain("case");
  });
  test("S12.1 routing block lists namespaced scenarios, not bare case", () => {
    const block = routingBlock();
    expect(block).toContain("/strictest-father:scenarios");
    expect(block).not.toMatch(/invoke \/case$/m); // 没有裸 /case 行
    expect(block).not.toMatch(/invoke \/scenarios$/m); // 也不是无前缀的 /scenarios
  });
});
