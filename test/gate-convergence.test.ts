// gate-convergence.test.ts — 门禁映射表的生命周期推演。
// 目标:一行 initiative 沿 status 单调档推进时,每一档恰好打开该开的门、关住该关的门;
//      code 与 non-code 两条轨道各推一遍。产物文件随阶段收尾逐个"落盘"(注入的 exists 集合)。
import { describe, expect, test } from "bun:test";
import { resolveGate } from "../bin/sf-phase-gate.ts";
import type { PlanTask, PlanStatus, ArtifactKey } from "../lib/plan-tasks.ts";

const PHASES = ["case-review", "implement", "review", "reflect"] as const;

/** 在指定档位+在场产物下,返回四个门各自的判决。 */
function gatesAt(
  status: PlanStatus,
  artifacts: Partial<Record<ArtifactKey, string>>,
  track: "code" | "non-code" = "code",
): Record<string, string> {
  const row: PlanTask = { id: "I1", title: "x", dt: "20260611", status, track, artifacts };
  const exists = (p: string): boolean => Object.values(artifacts).includes(p);
  const out: Record<string, string> = {};
  for (const ph of PHASES) {
    out[ph] = resolveGate([row], ph, "I1", false, exists).result.verdict;
  }
  return out;
}

describe("code 轨道:档位推进 → 门逐个打开", () => {
  test("planning:四门全关", () => {
    expect(gatesAt("planning", { design_doc: "d.md" })).toEqual({
      "case-review": "FAIL", implement: "FAIL", review: "FAIL", reflect: "FAIL",
    });
  });
  test("reviewed + autoplan 产物:只开 case-review", () => {
    expect(gatesAt("reviewed", { design_doc: "d.md", autoplan: "a.md" })).toEqual({
      "case-review": "PASS", implement: "FAIL", review: "FAIL", reflect: "FAIL",
    });
  });
  test("reviewed 但 autoplan 产物缺位:case-review 也不开(双校验)", () => {
    expect(gatesAt("reviewed", { design_doc: "d.md" })["case-review"]).toBe("FAIL");
  });
  test("scenarios-ready + scenarios 产物:开 case-review 与 implement", () => {
    expect(gatesAt("scenarios-ready", { autoplan: "a.md", scenarios: "s.md" })).toEqual({
      "case-review": "PASS", implement: "PASS", review: "FAIL", reflect: "FAIL",
    });
  });
  test("implementing + implement 产物:开 review(产物在场 = 实现已收尾)", () => {
    const g = gatesAt("implementing", { autoplan: "a.md", scenarios: "s.md", implement: "w.md" });
    expect(g["review"]).toBe("PASS");
    expect(g["reflect"]).toBe("FAIL");
  });
  test("implementing 但 implement 产物缺位:review 关(实现还在路上)", () => {
    expect(gatesAt("implementing", { autoplan: "a.md", scenarios: "s.md" })["review"]).toBe("FAIL");
  });
  test("reviewing + review 产物:开 reflect", () => {
    const g = gatesAt("reviewing", { autoplan: "a.md", scenarios: "s.md", implement: "w.md", review: "r.md" });
    expect(g["reflect"]).toBe("PASS");
  });
  test("done:全部门保持开(单调档只前进)", () => {
    expect(gatesAt("done", { autoplan: "a.md", scenarios: "s.md", implement: "w.md", review: "r.md" })).toEqual({
      "case-review": "PASS", implement: "PASS", review: "PASS", reflect: "PASS",
    });
  });
});

describe("non-code 轨道:跳过场景档", () => {
  test("reviewed + autoplan 产物:implement 直接开(无需 scenarios)", () => {
    const g = gatesAt("reviewed", { autoplan: "a.md" }, "non-code");
    expect(g["implement"]).toBe("PASS");
  });
  test("review/reflect 前置与 code 轨道一致(非代码也走评审收尾)", () => {
    const g = gatesAt("reviewing", { autoplan: "a.md", implement: "w.md", review: "r.md" }, "non-code");
    expect(g["review"]).toBe("PASS");
    expect(g["reflect"]).toBe("PASS");
  });
});

describe("close 终态", () => {
  test("close 行四门全关(statusRank=-1,永不达档)", () => {
    expect(gatesAt("close", { autoplan: "a.md", scenarios: "s.md", implement: "w.md", review: "r.md" })).toEqual({
      "case-review": "FAIL", implement: "FAIL", review: "FAIL", reflect: "FAIL",
    });
  });
});
