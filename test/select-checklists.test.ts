/**
 * @fileoverview selectChecklists 决策:scope 规则 + 命中率门控 + 旗标 → 每份清单 LOAD/SKIP。
 * 同输入同输出(确定性),这是"无歧义"的机器保证。每个分支 + 兜底各一例。
 */
import { describe, expect, test } from "bun:test";
import { selectChecklists } from "../bin/select-checklists.ts";

const ROSTER = ["correctness", "data-migration", "engineering", "maintainability", "performance", "security", "testing"];
const noFlags = { on: new Set<string>(), off: new Set<string>(), all: false };
const decisionOf = (sels: ReturnType<typeof selectChecklists>, name: string) =>
  sels.find((s) => s.checklist === name)!.decision;

describe("selectChecklists", () => {
  test("always-on 永远 LOAD(testing/maintainability)", () => {
    const sels = selectChecklists(ROSTER, ["backend"], ["node"], new Map(), noFlags);
    expect(decisionOf(sels, "testing")).toBe("LOAD");
    expect(decisionOf(sels, "maintainability")).toBe("LOAD");
  });

  test("code 规则:有代码改动 LOAD,无代码改动 SKIP", () => {
    const withCode = selectChecklists(ROSTER, ["backend"], [], new Map(), noFlags);
    expect(decisionOf(withCode, "correctness")).toBe("LOAD");
    expect(decisionOf(withCode, "engineering")).toBe("LOAD");
    const docsOnly = selectChecklists(ROSTER, ["docs"], [], new Map(), noFlags);
    expect(decisionOf(docsOnly, "correctness")).toBe("SKIP");
  });

  test("项目技术栈不等于本次代码改动", () => {
    const docsOnlyInNodeRepo = selectChecklists(ROSTER, ["docs"], ["node"], new Map(), noFlags);
    expect(decisionOf(docsOnlyInNodeRepo, "correctness")).toBe("SKIP");
    expect(decisionOf(docsOnlyInNodeRepo, "engineering")).toBe("SKIP");
    expect(decisionOf(docsOnlyInNodeRepo, "performance")).toBe("SKIP");
  });

  test("scope 条件:命中 LOAD,未命中 SKIP", () => {
    const dbDiff = selectChecklists(ROSTER, ["db", "backend"], [], new Map(), noFlags);
    expect(decisionOf(dbDiff, "data-migration")).toBe("LOAD");
    expect(decisionOf(dbDiff, "security")).toBe("LOAD");
    const frontendDiff = selectChecklists(ROSTER, ["frontend"], [], new Map(), noFlags);
    expect(decisionOf(frontendDiff, "performance")).toBe("LOAD");
    expect(decisionOf(frontendDiff, "security")).toBe("SKIP");
    expect(decisionOf(frontendDiff, "data-migration")).toBe("SKIP");
  });

  test("命中率门控:conditional 的 GATE_CANDIDATE → SKIP", () => {
    const tags = new Map([["performance", "GATE_CANDIDATE"]]);
    const sels = selectChecklists(ROSTER, ["backend", "frontend"], [], tags, noFlags);
    expect(decisionOf(sels, "performance")).toBe("SKIP");
    expect(sels.find((s) => s.checklist === "performance")!.reason).toContain("gated");
  });

  test("NEVER_GATE:scope 命中即便 GATE_CANDIDATE 也 LOAD", () => {
    const tags = new Map([["security", "GATE_CANDIDATE"], ["data-migration", "GATE_CANDIDATE"]]);
    const sels = selectChecklists(ROSTER, ["auth", "db"], [], tags, noFlags);
    expect(decisionOf(sels, "security")).toBe("LOAD");
    expect(decisionOf(sels, "data-migration")).toBe("LOAD");
  });

  test("always-on 不受命中率门控(只 conditional 才门控)", () => {
    const tags = new Map([["testing", "GATE_CANDIDATE"]]);
    const sels = selectChecklists(ROSTER, ["backend"], [], tags, noFlags);
    expect(decisionOf(sels, "testing")).toBe("LOAD");
  });

  test("旗标:--no-X 强制 SKIP,--X 强制 LOAD,--all 全开", () => {
    const off = selectChecklists(ROSTER, ["backend"], [], new Map(), { on: new Set(), off: new Set(["testing"]), all: false });
    expect(decisionOf(off, "testing")).toBe("SKIP");
    const on = selectChecklists(ROSTER, ["frontend"], [], new Map(), { on: new Set(["security"]), off: new Set(), all: false });
    expect(decisionOf(on, "security")).toBe("LOAD");
    const all = selectChecklists(ROSTER, ["docs"], [], new Map(), { on: new Set(), off: new Set(), all: true });
    expect(all.every((s) => s.decision === "LOAD")).toBe(true);
  });

  test("探测全空兜底:scope+stack 都空 → 全 LOAD(宁多勿漏)", () => {
    const sels = selectChecklists(ROSTER, [], [], new Map(), noFlags);
    expect(sels.every((s) => s.decision === "LOAD")).toBe(true);
    expect(sels.find((s) => s.checklist === "security")!.reason).toContain("fallback");
  });

  test("base 没解析 → 全 LOAD,即便 scope 非空(diff 是假象不可信)", () => {
    // scope 看似只碰 docs(正常会缩到 always-on),但 baseUnresolved=true 时必须全 LOAD。
    const sels = selectChecklists(ROSTER, ["docs"], ["node"], new Map(), noFlags, true);
    expect(sels.every((s) => s.decision === "LOAD")).toBe(true);
  });

  test("兜底下 --no-X 仍生效(旗标优先于兜底)", () => {
    const sels = selectChecklists(ROSTER, [], [], new Map(), { on: new Set(), off: new Set(["testing"]), all: false });
    expect(decisionOf(sels, "testing")).toBe("SKIP");
  });

  test("未列入规则表的清单 → 默认按 code 处理", () => {
    const codeCtx = selectChecklists(["mystery"], ["backend"], [], new Map(), noFlags);
    expect(decisionOf(codeCtx, "mystery")).toBe("LOAD");
    const docsCtx = selectChecklists(["mystery"], ["docs"], [], new Map(), noFlags);
    expect(decisionOf(docsCtx, "mystery")).toBe("SKIP");
  });
});
