// gate-convergence.test.ts — 门禁的生命周期推演。
// 目标:一行任务沿 status 单调档推进时,每一档恰好打开该开的门、关住该关的门;
//      code 与 non-code 两条轨道各推一遍。场景文件随阶段收尾"落盘"(注入的 exists)。
import { describe, expect, test } from "bun:test";
import { resolveGate, type GateEnv } from "../bin/sf-phase-gate.ts";
import type { PlanTask, PlanStatus } from "../lib/plan-tasks.ts";

const PHASES = ["case-review", "implement", "review"] as const;

/** 在指定档位+环境下,返回三个门各自的判决。 */
function gatesAt(
  status: PlanStatus,
  env: Partial<GateEnv>,
  track: "code" | "non-code" = "code",
): Record<string, string> {
  const row: PlanTask = {
    id: "T001", task_name: "x", task_type: "feature", track,
    group: "g1", branch: null, dt: "20260620-143500", updated: "20260620-143500",
    deps: [], files: ["a.ts"], verify: ["bun test"], why: "w", status, note: null,
  };
  const fullEnv: GateEnv = { autoplanVerdict: null, scenarioExists: () => false, ...env };
  const out: Record<string, string> = {};
  for (const ph of PHASES) {
    out[ph] = resolveGate([row], ph, "T001", false, fullEnv).result.verdict;
  }
  return out;
}

describe("code 轨道:档位推进 → 门逐个打开", () => {
  test("todo + 无 autoplan 判决:三门全关", () => {
    expect(gatesAt("todo", {})).toEqual({
      "case-review": "FAIL", implement: "FAIL", review: "FAIL",
    });
  });
  test("todo + autoplan PASS:只开 case-review", () => {
    expect(gatesAt("todo", { autoplanVerdict: "PASS" })).toEqual({
      "case-review": "PASS", implement: "FAIL", review: "FAIL",
    });
  });
  test("todo + autoplan FAIL:case-review 也不开(判决是门禁不是装饰)", () => {
    expect(gatesAt("todo", { autoplanVerdict: "FAIL" })["case-review"]).toBe("FAIL");
  });
  test("scenarios 档 + 场景文件在场:开 implement", () => {
    const g = gatesAt("scenarios", { autoplanVerdict: "PASS", scenarioExists: () => true });
    expect(g["implement"]).toBe("PASS");
    expect(g["review"]).toBe("FAIL");
  });
  test("scenarios 档但场景文件缺位:implement 关(复式记账,宣称+物证缺一不可)", () => {
    expect(gatesAt("scenarios", { autoplanVerdict: "PASS" })["implement"]).toBe("FAIL");
  });
  test("implement 档:开 review", () => {
    const g = gatesAt("implement", { autoplanVerdict: "PASS", scenarioExists: () => true });
    expect(g["review"]).toBe("PASS");
  });
  test("done:全部门保持开(单调档只前进)", () => {
    expect(gatesAt("done", { autoplanVerdict: "PASS", scenarioExists: () => true })).toEqual({
      "case-review": "PASS", implement: "PASS", review: "PASS",
    });
  });
});

describe("non-code 轨道:跳过场景档", () => {
  test("todo + autoplan PASS:implement 直接开(无需 scenarios)", () => {
    const g = gatesAt("todo", { autoplanVerdict: "PASS" }, "non-code");
    expect(g["implement"]).toBe("PASS");
  });
  test("review 前置与 code 轨道一致(非代码也走评审收尾)", () => {
    const g = gatesAt("implement", { autoplanVerdict: "PASS" }, "non-code");
    expect(g["review"]).toBe("PASS");
  });
});

describe("close 终态", () => {
  test("close 行三门全关(已裁撤无工可开)", () => {
    expect(gatesAt("close", { autoplanVerdict: "PASS", scenarioExists: () => true })).toEqual({
      "case-review": "FAIL", implement: "FAIL", review: "FAIL",
    });
  });
});
