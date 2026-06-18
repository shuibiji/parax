/**
 * @fileoverview routing 的场景测试。
 */
import { describe, expect, test } from "bun:test";
import { ROUTING_PHASES } from "../lib/skill-routing.ts";
import { genPreambleRoutingSetup } from "../scripts/generators/gen-preamble-routing-setup.ts";

// ── routing ───────────────────────────────────────────────────────
describe("routing", () => {
  test("scenarios is a user-facing routing phase, not bare 'case'", () => {
    expect(ROUTING_PHASES).toContain("scenarios");
    expect(ROUTING_PHASES).not.toContain("case");
  });
  test("routing setup 生成的块用命名空间 skill,无裸 /case", () => {
    const block = genPreambleRoutingSetup(2);
    expect(block).toContain("/strictest-father:scenarios");
    expect(block).not.toMatch(/invoke \/case$/m);
    expect(block).not.toMatch(/invoke \/scenarios$/m);
  });
});
