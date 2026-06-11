// plan-tasks 台账纯逻辑测试:status 枚举/转换、单行+整文件校验、门禁判定、phase 映射、code 推导。
import { describe, expect, test } from "bun:test";
import {
  PLAN_STATUS,
  isValidStatus,
  canTransition,
  validatePlanTask,
  validatePlanTasks,
  gateVerdict,
  phaseRequirement,
  deriveCode,
  artifactDir,
  artifactPointer,
  GATE_PHASES,
  ARTIFACT_KEYS,
  type PlanTask,
} from "../lib/plan-tasks.ts";

const ok = (over: Partial<PlanTask> = {}): PlanTask => ({
  id: "I1", title: "redis 单机连接", dt: "20260611", status: "todo", artifacts: {}, ...over,
});

describe("status 枚举 + 转换", () => {
  test("PLAN_STATUS 单调档含 7 档", () => {
    expect(PLAN_STATUS).toEqual(["todo", "planning", "reviewed", "scenarios-ready", "implementing", "reviewing", "done"]);
  });
  test("isValidStatus: 合法档 + close 通过,其它拒", () => {
    expect(isValidStatus("planning")).toBe(true);
    expect(isValidStatus("close")).toBe(true);
    expect(isValidStatus("bogus")).toBe(false);
  });
  test("canTransition: 前进合法", () => {
    expect(canTransition("todo", "planning")).toBe(true);
    expect(canTransition("planning", "reviewed")).toBe(true);
    expect(canTransition("planning", "planning")).toBe(true); // 同档幂等
  });
  test("canTransition: 后退非法", () => {
    expect(canTransition("reviewed", "planning")).toBe(false);
    expect(canTransition("done", "reviewing")).toBe(false);
  });
  test("canTransition: 任意档可转 close;close 是终态不可再转", () => {
    expect(canTransition("implementing", "close")).toBe(true);
    expect(canTransition("todo", "close")).toBe(true);
    expect(canTransition("close", "planning")).toBe(false);
  });
});

describe("validatePlanTask（单行）", () => {
  test("合法行 → 无错", () => {
    expect(validatePlanTask(ok())).toEqual([]);
  });
  test("缺/空 id、title、dt → 各报一错", () => {
    expect(validatePlanTask(ok({ id: "" })).some((e) => e.includes("id"))).toBe(true);
    expect(validatePlanTask(ok({ title: "" })).some((e) => e.includes("title"))).toBe(true);
    expect(validatePlanTask(ok({ dt: "" })).some((e) => e.includes("dt"))).toBe(true);
  });
  test("非法 status → 报错", () => {
    expect(validatePlanTask(ok({ status: "bogus" as any })).some((e) => e.includes("status"))).toBe(true);
  });
  test("artifacts 含未知 key → 报错", () => {
    expect(validatePlanTask(ok({ artifacts: { bogus_key: "x.md" } as any })).some((e) => e.includes("artifact"))).toBe(true);
  });
  test("artifacts 值非字符串 → 报错", () => {
    expect(validatePlanTask(ok({ artifacts: { design_doc: 5 } as any })).some((e) => e.includes("design_doc"))).toBe(true);
  });
  test("非对象 → 报错", () => {
    expect(validatePlanTask("nope").length).toBeGreaterThan(0);
  });
  test("track 合法值通过,越界值报错,缺省不报", () => {
    expect(validatePlanTask(ok({ track: "code" }))).toEqual([]);
    expect(validatePlanTask(ok({ track: "non-code" }))).toEqual([]);
    expect(validatePlanTask(ok({ track: "paper" as any })).some((e) => e.includes("track"))).toBe(true);
    expect(validatePlanTask(ok())).toEqual([]);
  });
});

describe("phaseRequirement（phase → 最低档 + 前置产物 映射）", () => {
  test("GATE_PHASES 闭集为四个主链门禁", () => {
    expect([...GATE_PHASES]).toEqual(["case-review", "implement", "review", "reflect"]);
  });
  test("case-review:须 reviewed 档 + autoplan 产物", () => {
    expect(phaseRequirement("case-review", true)).toEqual({ minStatus: "reviewed", artifactKey: "autoplan" });
  });
  test("implement 代码型:须 scenarios-ready 档 + scenarios 产物", () => {
    expect(phaseRequirement("implement", true)).toEqual({ minStatus: "scenarios-ready", artifactKey: "scenarios" });
  });
  test("implement 非代码型:跳过场景档,须 reviewed 档 + autoplan 产物", () => {
    expect(phaseRequirement("implement", false)).toEqual({ minStatus: "reviewed", artifactKey: "autoplan" });
  });
  test("review:须 implementing 档 + implement 产物(产物在场 = 实现已收尾)", () => {
    expect(phaseRequirement("review", true)).toEqual({ minStatus: "implementing", artifactKey: "implement" });
  });
  test("reflect:须 reviewing 档 + review 产物", () => {
    expect(phaseRequirement("reflect", true)).toEqual({ minStatus: "reviewing", artifactKey: "review" });
  });
  test("未知 phase → RangeError", () => {
    expect(() => phaseRequirement("bogus", true)).toThrow(RangeError);
  });
});

describe("artifactDir（产物键 → 子目录映射）", () => {
  test("五个子目录:design-docs/plan-reviews/scenarios/work/retro", () => {
    expect(artifactDir("design_doc")).toBe("design-docs");
    expect(artifactDir("scenarios")).toBe("scenarios");
    expect(artifactDir("plan_review")).toBe("plan-reviews");
    expect(artifactDir("tech_review")).toBe("plan-reviews");
    expect(artifactDir("autoplan")).toBe("plan-reviews");
    expect(artifactDir("implement")).toBe("work");
    expect(artifactDir("review")).toBe("work");
    expect(artifactDir("retro")).toBe("retro");
  });
  test("每个合法产物键都有子目录(映射全覆盖)", () => {
    for (const k of ARTIFACT_KEYS) {
      expect(artifactDir(k).length).toBeGreaterThan(0);
    }
  });
  test("artifactPointer:裸文件名 → 加子目录前缀;已带路径 → 原样", () => {
    expect(artifactPointer("design_doc", "x.md")).toBe("design-docs/x.md");
    expect(artifactPointer("autoplan", "x-autoplan.md")).toBe("plan-reviews/x-autoplan.md");
    expect(artifactPointer("implement", "work/x-implement.md")).toBe("work/x-implement.md");
  });
});

describe("deriveCode（code-ness 推导:flag > track > fail-safe code）", () => {
  test("--code 显式 override 恒为 true", () => {
    expect(deriveCode("non-code", true)).toBe(true);
  });
  test("track=code → true;track=non-code → false", () => {
    expect(deriveCode("code", false)).toBe(true);
    expect(deriveCode("non-code", false)).toBe(false);
  });
  test("无 track → fail-safe 取 code(true)", () => {
    expect(deriveCode(undefined, false)).toBe(true);
  });
});

describe("validatePlanTasks（整文件）", () => {
  test("全合法 + id 唯一 → 无错", () => {
    expect(validatePlanTasks([ok({ id: "I1" }), ok({ id: "I2" })], [])).toEqual([]);
  });
  test("id 撞号 → 报错", () => {
    expect(validatePlanTasks([ok({ id: "I1" }), ok({ id: "I1" })], []).some((e) => e.includes("duplicate"))).toBe(true);
  });
  test("坏 JSON 行说明直接计入错误", () => {
    expect(validatePlanTasks([], ["line 2: malformed JSON"]).length).toBe(1);
  });
});

describe("gateVerdict（SC-8:status 档 + 产物存在双校验）", () => {
  const exists = (p: string) => p === "scenarios/x.md";
  test("status 够档 + 产物在 → PASS", () => {
    const t = ok({ status: "scenarios-ready", artifacts: { scenarios: "scenarios/x.md" } });
    expect(gateVerdict(t, "scenarios-ready", "scenarios", exists).ok).toBe(true);
  });
  test("status 不够档 → FAIL", () => {
    const t = ok({ status: "planning", artifacts: { scenarios: "scenarios/x.md" } });
    expect(gateVerdict(t, "scenarios-ready", "scenarios", exists).ok).toBe(false);
  });
  test("status 够但产物文件不存在 → FAIL", () => {
    const t = ok({ status: "scenarios-ready", artifacts: { scenarios: "scenarios/missing.md" } });
    expect(gateVerdict(t, "scenarios-ready", "scenarios", exists).ok).toBe(false);
  });
  test("不要求产物(artifactKey=null)时只看 status 档", () => {
    const t = ok({ status: "reviewed", artifacts: {} });
    expect(gateVerdict(t, "reviewed", null, exists).ok).toBe(true);
  });
});
