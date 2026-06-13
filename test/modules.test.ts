// routing 的场景测试(SC-12)。
import { describe, expect, test } from "bun:test";
import { ROUTING_PHASES, routingBlock } from "../lib/skill-routing.ts";

// ── SC-12 routing ───────────────────────────────────────────────────────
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
