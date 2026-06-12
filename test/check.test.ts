// check.test.ts — scripts/repo-check.ts 的纯逻辑测试(死命令判定 + 状态闭环)。
// 编排部分(spawn bun test/tsc/build)是 I/O,不在此单测;这里只测可纯化的部分。
import { describe, expect, test } from "bun:test";
import { deadCommands, missingRequiredCalls, SKILL_REQUIRED_CALLS, stampedStatuses, lifecycleGaps, preambleWiringGaps, commentBanHits, adapterSectionGaps } from "../scripts/repo-check.ts";

describe("preambleWiringGaps (tier ⟺ token 接线)", () => {
  test("声明 tier + 恰一个 token → 无违规", () => {
    const tmpls = [{ skill: "plan", content: "---\npreamble-tier: 3\n---\n{{PREAMBLE}}\nbody" }];
    expect(preambleWiringGaps(tmpls)).toEqual([]);
  });
  test("无 tier + 无 token(reference 类 skill)→ 无违规", () => {
    const tmpls = [{ skill: "bdd", content: "---\nname: bdd\n---\nrules only" }];
    expect(preambleWiringGaps(tmpls)).toEqual([]);
  });
  test("声明 tier 但没有 token → 死配置,违规", () => {
    const tmpls = [{ skill: "tdd", content: "---\npreamble-tier: 1\n---\nbody" }];
    expect(preambleWiringGaps(tmpls)).toEqual(["tdd(tier=yes,tokens=0)"]);
  });
  test("有 token 但没声明 tier → 隐式默认档,违规", () => {
    const tmpls = [{ skill: "x", content: "---\nname: x\n---\n{{PREAMBLE}}" }];
    expect(preambleWiringGaps(tmpls)).toEqual(["x(tier=no,tokens=1)"]);
  });
  test("token 出现两次 → 双倍注入,违规", () => {
    const tmpls = [{ skill: "y", content: "preamble-tier: 2\n{{PREAMBLE}}\n{{PREAMBLE}}" }];
    expect(preambleWiringGaps(tmpls)).toEqual(["y(tier=yes,tokens=2)"]);
  });
});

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
    const req = { review: ["sf-phase-gate", "sf-merge-gate"] };
    const get = () => "bun .../bin/sf-phase-gate.ts review <doc> ... bun .../bin/sf-merge-gate.ts <slug> <json>";
    expect(missingRequiredCalls(req, get)).toEqual([]);
  });
  test("命令只在散文里提、没有 bin/ 调用 → 记为缺失(正是 review 丢 timeline 那类洞)", () => {
    const req = { review: ["sf-phase-gate", "sf-merge-gate"] };
    const get = () => "bun .../bin/sf-phase-gate.ts review <doc> ... write timeline review-audit";
    expect(missingRequiredCalls(req, get)).toEqual([{ skill: "review", missing: ["sf-merge-gate"] }]);
  });
  test("多 skill 各自核对,只报有缺的", () => {
    const req = { plan: ["sf-code-detect"], review: ["sf-tasks"] };
    const get = (s: string) => (s === "plan" ? "bun .../bin/sf-code-detect.ts <doc>" : "no calls");
    expect(missingRequiredCalls(req, get)).toEqual([{ skill: "review", missing: ["sf-tasks"] }]);
  });
  test("真实矩阵自洽:每个 skill 至少要求 1 条命令(矩阵本身非空)", () => {
    for (const [skill, cmds] of Object.entries(SKILL_REQUIRED_CALLS)) {
      expect(cmds.length, `${skill} 的契约命令不应为空`).toBeGreaterThan(0);
    }
  });
  test("矩阵已迁台账:台账消费 skill 要求 sf-tasks,不再要求 sf-header-set", () => {
    for (const skill of ["plan", "split", "scenarios", "implement", "review"]) {
      expect(SKILL_REQUIRED_CALLS[skill], `${skill} 应要求 sf-tasks`).toContain("sf-tasks");
      expect(SKILL_REQUIRED_CALLS[skill]).not.toContain("sf-header-set");
    }
    // autoplan 是纯评审:产 Verdict 机器行,不碰台账
    expect(SKILL_REQUIRED_CALLS["autoplan"]).not.toContain("sf-tasks");
  });
});

describe("状态闭环(台账 set-status 盖档)", () => {
  test("stampedStatuses:收集 set-status 实盖档(占位符 <slug> <req> <id> 也匹配)", () => {
    const stamped = stampedStatuses([
      "run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts set-status <slug> <req> <id> scenarios`",
      "... bin/sf-tasks.ts set-status <slug> <req> <oldId> close ...",
    ]);
    expect(stamped.has("scenarios")).toBe(true);
    expect(stamped.has("close")).toBe(true);
  });
  test("stampedStatuses:add 命令带 \"status\":\"todo\" 时记 todo 档(新行初始档)", () => {
    const stamped = stampedStatuses([
      'run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts add <slug> \'{"id":"I1","status":"todo"}\'`',
    ]);
    expect(stamped.has("todo")).toBe(true);
  });
  test("lifecycleGaps:枚举有档没人盖 → dead-status;盖了不在枚举 → stray-status", () => {
    const gaps = lifecycleGaps(["todo", "planning"], new Set(["planning", "bogus"]));
    expect(gaps).toContain("dead-status:todo");
    expect(gaps).toContain("stray-status:bogus");
  });
});

describe("commentBanHits(注释三禁扫描)", () => {
  // 禁词在测试里必须拆开拼接:本文件自己也被扫描器逐行扫,整词写出来会被当成违规注释。
  test("整行注释命中禁词 → 报", () => {
    expect(commentBanHits("// 对" + "标某外部项目的实现").length).toBe(1);
  });
  test("行尾注释命中 → 报", () => {
    expect(commentBanHits("const a = 1; // porce" + "lain output").length).toBe(1);
  });
  test("块注释行(* 开头)命中 → 报", () => {
    expect(commentBanHits(" * Phase 3 的遗留").length).toBe(1);
  });
  test("纯代码行不报;无禁词注释不报", () => {
    expect(commentBanHits("const tailorMade = 1;\n// 正常注释")).toEqual([]);
  });
});

describe("adapterSectionGaps(名册缺 skill 分支)", () => {
  test("名册里的 skill 在清单里找不到 → 显式上报,不静默跳过", () => {
    const gaps = adapterSectionGaps([{ skill: "codex", content: "sf-type: adapter\n" }]);
    expect(gaps.some((g) => g.skill === "codegraph" && g.missing.includes("<skill not found>"))).toBe(true);
  });
});
