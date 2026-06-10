// check.test.ts — scripts/repo-check.ts 的纯逻辑测试(死命令判定)。
// 编排部分(spawn bun test/tsc/build)是 I/O,不在此单测;这里只测可纯化的 deadCommands。
import { describe, expect, test } from "bun:test";
import { deadCommands, missingRequiredCalls, SKILL_REQUIRED_CALLS } from "../scripts/repo-check.ts";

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
    const req = { plan: ["sf-code-detect"], review: ["sf-trace-coverage"] };
    const get = (s: string) => (s === "plan" ? "bun .../bin/sf-code-detect.ts <doc>" : "no calls");
    expect(missingRequiredCalls(req, get)).toEqual([{ skill: "review", missing: ["sf-trace-coverage"] }]);
  });
  test("真实矩阵自洽:每个 skill 至少要求 1 条命令(矩阵本身非空)", () => {
    for (const [skill, cmds] of Object.entries(SKILL_REQUIRED_CALLS)) {
      expect(cmds.length, `${skill} 的契约命令不应为空`).toBeGreaterThan(0);
    }
  });
});
