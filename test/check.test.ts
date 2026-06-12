// check.test.ts — scripts/repo-check.ts 的纯逻辑测试(死命令判定 + 状态闭环)。
// 编排部分(spawn bun test/tsc/build)是 I/O,不在此单测;这里只测可纯化的部分。
import { describe, expect, test } from "bun:test";
import { deadCommands, missingRequiredCalls, SKILL_REQUIRED_CALLS, stampedStatuses, lifecycleGaps } from "../scripts/repo-check.ts";

describe("deadCommands", () => {
  test("命令被某个 skill 以 bin/<名> 真实调用 → 不算死", () => {
    const bins = ["sf-phase-gate"];
    const skills = ["...run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts implement <doc>`..."];
    expect(deadCommands(bins, skills)).toEqual([]);
  });
  test("没有任何 skill 调用 → 算死命令", () => {
    expect(deadCommands(["sf-orphan"], ["nothing here"])).toEqual(["sf-orphan"]);
  });
  test("只是裸名提及(不带 bin/ 路径)→ 仍算死(防被 preamble 提及骗到)", () => {
    expect(deadCommands(["sf-slug"], ["see e.g. sf-slug for details"])).toEqual(["sf-slug"]);
  });
  test("混合:活的剔除,死的保留", () => {
    const bins = ["sf-phase-gate", "sf-orphan"];
    const skills = ["bun .../bin/sf-phase-gate.ts review <doc>"];
    expect(deadCommands(bins, skills)).toEqual(["sf-orphan"]);
  });
});

describe("missingRequiredCalls (flow conformance)", () => {
  test("全部契约命令以 bin/<名> 在场 → 无缺口", () => {
    const req = { review: ["sf-phase-gate", "sf-timeline-log"] };
    const get = () => "bun .../bin/sf-phase-gate.ts review <doc> ... bun .../bin/sf-timeline-log.ts <slug> <json>";
    expect(missingRequiredCalls(req, get)).toEqual([]);
  });
  test("命令只在散文里提、没有 bin/ 调用 → 记为缺失(正是 review 丢 timeline 那类洞)", () => {
    const req = { review: ["sf-phase-gate", "sf-timeline-log"] };
    const get = () => "bun .../bin/sf-phase-gate.ts review <doc> ... write timeline review-audit";
    expect(missingRequiredCalls(req, get)).toEqual([{ skill: "review", missing: ["sf-timeline-log"] }]);
  });
  test("多 skill 各自核对,只报有缺的", () => {
    const req = { plan: ["sf-code-detect"], review: ["sf-plan-tasks"] };
    const get = (s: string) => (s === "plan" ? "bun .../bin/sf-code-detect.ts <doc>" : "no calls");
    expect(missingRequiredCalls(req, get)).toEqual([{ skill: "review", missing: ["sf-plan-tasks"] }]);
  });
  test("真实矩阵自洽:每个 skill 至少要求 1 条命令(矩阵本身非空)", () => {
    for (const [skill, cmds] of Object.entries(SKILL_REQUIRED_CALLS)) {
      expect(cmds.length, `${skill} 的契约命令不应为空`).toBeGreaterThan(0);
    }
  });
  test("矩阵已迁台账:台账消费 skill 要求 sf-plan-tasks,不再要求 sf-header-set", () => {
    for (const skill of ["plan", "split", "case-review", "implement", "review"]) {
      expect(SKILL_REQUIRED_CALLS[skill], `${skill} 应要求 sf-plan-tasks`).toContain("sf-plan-tasks");
      expect(SKILL_REQUIRED_CALLS[skill]).not.toContain("sf-header-set");
    }
    // autoplan 是纯评审:产 Verdict 机器行,不碰台账
    expect(SKILL_REQUIRED_CALLS["autoplan"]).not.toContain("sf-plan-tasks");
  });
});

describe("状态闭环(台账 set-status 盖档)", () => {
  test("stampedStatuses:收集 set-status 实盖档(占位符 <slug> <req> <id> 也匹配)", () => {
    const stamped = stampedStatuses([
      "run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts set-status <slug> <req> <id> scenarios`",
      "... bin/sf-plan-tasks.ts set-status <slug> <req> <oldId> close ...",
    ]);
    expect(stamped.has("scenarios")).toBe(true);
    expect(stamped.has("close")).toBe(true);
  });
  test("stampedStatuses:add 命令带 \"status\":\"todo\" 时记 todo 档(新行初始档)", () => {
    const stamped = stampedStatuses([
      'run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts add <slug> \'{"id":"I1","status":"todo"}\'`',
    ]);
    expect(stamped.has("todo")).toBe(true);
  });
  test("lifecycleGaps:枚举有档没人盖 → dead-status;盖了不在枚举 → stray-status", () => {
    const gaps = lifecycleGaps(["todo", "planning"], new Set(["planning", "bogus"]));
    expect(gaps).toContain("dead-status:todo");
    expect(gaps).toContain("stray-status:bogus");
  });
});
