/**
 * @fileoverview scripts/repo-check.ts 的纯逻辑测试(死命令 / 流程符合性 / 接线 / 注释三禁)。
 * 编排部分(spawn bun test/tsc/build)是 I/O,不在此单测;这里只测可纯化的部分。
 */
import { describe, expect, test } from "bun:test";
import { deadCommands, missingRequiredCalls, SKILL_REQUIRED_CALLS, preambleWiringGaps, commentBanHits, adapterSectionGaps, docFileRefOffenders } from "../scripts/repo-check.ts";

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
  test("矩阵去台账化:管线 skill 不再要求 sf-tasks", () => {
    for (const skill of ["plan", "autoplan", "scenarios", "implement", "review"]) {
      if (SKILL_REQUIRED_CALLS[skill]) {
        expect(SKILL_REQUIRED_CALLS[skill], `${skill} 不应要求 sf-tasks`).not.toContain("sf-tasks");
      }
    }
    expect(SKILL_REQUIRED_CALLS["split"]).toBeUndefined(); // split skill removed
  });
});

describe("commentBanHits(注释三禁扫描)", () => {
  // 禁词在测试里必须拆开拼接:本文件自己也被扫描器逐行扫,整词写出来会被当成违规注释。
  test("整行注释命中禁词 → 报", () => {
    expect(commentBanHits("// porce" + "lain — 对照外部实现").length).toBe(1);
  });
  test("行尾注释命中 → 报", () => {
    expect(commentBanHits("const a = 1; // porce" + "lain output").length).toBe(1);
  });
  test("块注释行(* 开头)命中 → 报", () => {
    expect(commentBanHits(" * Phase 3 的遗留").length).toBe(1);
  });
  test("规格编号 I数字 / SC-N / CN-N / S步骤 在注释里 → 报", () => {
    expect(commentBanHits("// I" + "13 的实现阶段").length).toBe(1);
    expect(commentBanHits("// 见 SC" + "-6 对账").length).toBe(1);
    expect(commentBanHits("// 约束 CN" + "-3").length).toBe(1);
    expect(commentBanHits("// 步骤 S" + "3.3 的断言").length).toBe(1);
  });
  test("裸 P档号在注释里 → 报", () => {
    expect(commentBanHits("// 优先 P" + "1 先做").length).toBe(1);
  });
  test("codex 的 [P1] 标记不算规格号 → 不报", () => {
    expect(commentBanHits("// codex 的 [P1] 优先级标记")).toEqual([]);
  });
  test("纯代码行不报;无禁词注释不报", () => {
    expect(commentBanHits("const customBuilt = 1;\n// 正常注释")).toEqual([]);
  });
});

describe("adapterSectionGaps(名册缺 skill 分支)", () => {
  test("名册里的 skill 在清单里找不到 → 显式上报,不静默跳过", () => {
    const gaps = adapterSectionGaps([{ skill: "codex", content: "sf-type: adapter\n" }]);
    expect(gaps.some((g) => g.skill === "codegraph" && g.missing.includes("<skill not found>"))).toBe(true);
  });
});

describe("docFileRefOffenders(文档幽灵文件引用)", () => {
  const exists = (p: string): boolean => p === "bin/sf-codex-run.ts" || p === "lib/codex.ts";
  test("引用真实文件 → 无违规", () => {
    const docs = [{ skill: "codex", content: "see bin/sf-codex-run.ts and lib/codex.ts" }];
    expect(docFileRefOffenders(docs, exists)).toEqual([]);
  });
  test("引用不存在的文件 → 报该 skill + 缺失路径", () => {
    const docs = [{ skill: "codex", content: "uses lib/codex-probe.ts and bin/sf-codex-check.ts" }];
    const gaps = docFileRefOffenders(docs, exists);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.missing).toContain("lib/codex-probe.ts");
    expect(gaps[0]!.missing).toContain("bin/sf-codex-check.ts");
  });
  test("花括号展开(sf-x-{a,b}.ts)是简写,跳过不查", () => {
    const docs = [{ skill: "codex", content: "bin/sf-codex-{probe,parse,detect}.ts" }];
    expect(docFileRefOffenders(docs, exists)).toEqual([]);
  });
  test("带 STALE 标记的 skill 暂免检查(即便引用幽灵文件)", () => {
    const docs = [{ skill: "implement", content: "<!-- STALE: rewrite pending -->\nbin/sf-tasks.ts" }];
    expect(docFileRefOffenders(docs, exists)).toEqual([]);
  });
});
