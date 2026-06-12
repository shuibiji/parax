// tasks 台账纯逻辑测试:14 字段行校验、状态机、防环、残引、时间格式、code 推导。
import { describe, expect, test } from "bun:test";
import {
  withinScope,
  TASK_STATUS,
  isValidStatus,
  canTransition,
  validateTask,
  validateTasks,
  closeBlockers,
  deriveCode,
  nowStamp,
  isValidStamp,
  type Task,
} from "../lib/tasks.ts";

/** 一行全字段合法的任务(覆盖默认值,单测基准行)。 */
const ok = (over: Partial<Task> = {}): Task => ({
  id: "T001",
  task_name: "迁移实体映射",
  task_type: "refactor",
  track: "code",
  group: "mapping-merge",
  branch: null,
  dt: "20260620-143500",
  updated: "20260620-143500",
  deps: [],
  files: ["src/a.ts"],
  verify: ["bun test"],
  why: "消除双写; 对外契约不动",
  status: "todo",
  note: null,
  ...over,
});

describe("status 枚举 + 转换", () => {
  test("TASK_STATUS 单调档含 5 档(close 是终态不在列)", () => {
    expect(TASK_STATUS).toEqual(["todo", "scenarios", "implement", "review", "done"]);
  });
  test("isValidStatus: 合法档 + close 通过,其它拒", () => {
    expect(isValidStatus("scenarios")).toBe(true);
    expect(isValidStatus("close")).toBe(true);
    expect(isValidStatus("planning")).toBe(false); // 旧档已死
  });
  test("canTransition: 前进/跳档/同档合法,后退非法", () => {
    expect(canTransition("todo", "scenarios")).toBe(true);
    expect(canTransition("todo", "implement")).toBe(true); // non-code 跳过场景档
    expect(canTransition("implement", "implement")).toBe(true);
    expect(canTransition("review", "implement")).toBe(false);
  });
  test("canTransition: 任意档可转 close;close 是终态", () => {
    expect(canTransition("todo", "close")).toBe(true);
    expect(canTransition("review", "close")).toBe(true);
    expect(canTransition("close", "todo")).toBe(false);
  });
});

describe("validateTask(单行 14 字段)", () => {
  test("合法行 → 无错", () => {
    expect(validateTask(ok())).toEqual([]);
  });
  test("id 必须 ^T\\d{3}$", () => {
    expect(validateTask(ok({ id: "T1" })).some((e) => e.includes("id"))).toBe(true);
    expect(validateTask(ok({ id: "I1" })).some((e) => e.includes("id"))).toBe(true);
    expect(validateTask(ok({ id: "T1000" })).some((e) => e.includes("id"))).toBe(true);
  });
  test("task_name/why 必须非空", () => {
    expect(validateTask(ok({ task_name: "" })).some((e) => e.includes("task_name"))).toBe(true);
    expect(validateTask(ok({ why: " " })).some((e) => e.includes("why"))).toBe(true);
  });
  test("task_type 闭集 feature|change|refactor", () => {
    expect(validateTask(ok({ task_type: "feature" }))).toEqual([]);
    expect(validateTask(ok({ task_type: "bugfix" as never })).some((e) => e.includes("task_type"))).toBe(true);
  });
  test("track 可缺省(=code);越界值报错", () => {
    const r = ok();
    delete (r as Partial<Task>).track;
    expect(validateTask(r)).toEqual([]);
    expect(validateTask(ok({ track: "paper" as never })).some((e) => e.includes("track"))).toBe(true);
  });
  test("group 必须 ASCII 短横线键", () => {
    expect(validateTask(ok({ group: "kafka-offset" }))).toEqual([]);
    expect(validateTask(ok({ group: "组一" })).some((e) => e.includes("group"))).toBe(true);
    expect(validateTask(ok({ group: "" })).some((e) => e.includes("group"))).toBe(true);
  });
  test("branch 必须 string|null", () => {
    expect(validateTask(ok({ branch: "refactor-x" }))).toEqual([]);
    expect(validateTask(ok({ branch: 5 as never })).some((e) => e.includes("branch"))).toBe(true);
  });
  test("dt/updated 强制 YYYYMMDD-HHMMSS(日期级/ISO 拒)", () => {
    expect(validateTask(ok({ dt: "20260620" })).some((e) => e.includes("dt"))).toBe(true);
    expect(validateTask(ok({ updated: "2026-06-20T14:35:00Z" })).some((e) => e.includes("updated"))).toBe(true);
  });
  test("dt/updated 形对历错也拒(13 月 32 日不许进账)", () => {
    expect(validateTask(ok({ dt: "20261332-147099" })).some((e) => e.includes("dt"))).toBe(true);
    expect(validateTask(ok({ updated: "20260231-120000" })).some((e) => e.includes("updated"))).toBe(true);
  });
  test("deps 必须 T 号数组且不许自引", () => {
    expect(validateTask(ok({ deps: ["T002"] }))).toEqual([]);
    expect(validateTask(ok({ deps: ["I1"] })).some((e) => e.includes("deps"))).toBe(true);
    expect(validateTask(ok({ id: "T001", deps: ["T001"] })).some((e) => e.includes("deps"))).toBe(true);
  });
  test("files/verify 必须字符串数组(条目非空)", () => {
    expect(validateTask(ok({ files: [""] })).some((e) => e.includes("files"))).toBe(true);
    expect(validateTask(ok({ verify: [3 as never] })).some((e) => e.includes("verify"))).toBe(true);
  });
  test("note 必须 string|null", () => {
    expect(validateTask(ok({ note: "首轮 BLOCKED: xx,已修" }))).toEqual([]);
    expect(validateTask(ok({ note: 0 as never })).some((e) => e.includes("note"))).toBe(true);
  });
  test("非对象 → 报错", () => {
    expect(validateTask("nope").length).toBeGreaterThan(0);
  });
});

describe("validateTasks(整账)", () => {
  test("全合法 + id 唯一 + deps 可解析 → 无错", () => {
    expect(validateTasks([ok({ id: "T001" }), ok({ id: "T002", deps: ["T001"] })], [])).toEqual([]);
  });
  test("id 撞号 → 报错", () => {
    expect(validateTasks([ok(), ok()], []).some((e) => e.includes("duplicate"))).toBe(true);
  });
  test("deps 引了账外任务号 → 报错(只许引本账内)", () => {
    const errs = validateTasks([ok({ deps: ["T099"] })], []);
    expect(errs.some((e) => e.includes("T099"))).toBe(true);
  });
  test("deps 成环 → 报错", () => {
    const errs = validateTasks(
      [ok({ id: "T001", deps: ["T002"] }), ok({ id: "T002", deps: ["T001"] })],
      [],
    );
    expect(errs.some((e) => e.includes("cycle"))).toBe(true);
  });
  test("存活行 deps 指向 close 行 → 报错(残引)", () => {
    const errs = validateTasks(
      [ok({ id: "T001", status: "close" }), ok({ id: "T002", deps: ["T001"] })],
      [],
    );
    expect(errs.some((e) => e.includes("closed"))).toBe(true);
  });
  test("done 行 deps 指向 close 行不算残引(历史已完,不再开工)", () => {
    expect(validateTasks(
      [ok({ id: "T001", status: "close" }), ok({ id: "T002", deps: ["T001"], status: "done" })],
      [],
    )).toEqual([]);
  });
  test("坏 JSON 行说明直接计入错误", () => {
    expect(validateTasks([], ["line 2: malformed JSON"]).length).toBe(1);
  });
});

describe("closeBlockers(裁撤前的残引检查)", () => {
  test("有存活行依赖它 → 列出依赖方", () => {
    const rows = [ok({ id: "T001" }), ok({ id: "T002", deps: ["T001"] })];
    expect(closeBlockers(rows, "T001")).toEqual(["T002"]);
  });
  test("依赖方已 done/close → 不阻断", () => {
    const rows = [
      ok({ id: "T001" }),
      ok({ id: "T002", deps: ["T001"], status: "done" }),
      ok({ id: "T003", deps: ["T001"], status: "close" }),
    ];
    expect(closeBlockers(rows, "T001")).toEqual([]);
  });
});

describe("deriveCode(flag > track > fail-safe code)", () => {
  test("--code 显式 override 恒为 true", () => {
    expect(deriveCode("non-code", true)).toBe(true);
  });
  test("track=code → true;track=non-code → false;缺省 → true", () => {
    expect(deriveCode("code", false)).toBe(true);
    expect(deriveCode("non-code", false)).toBe(false);
    expect(deriveCode(undefined, false)).toBe(true);
  });
});

describe("nowStamp(全局时间规约 YYYYMMDD-HHMMSS)", () => {
  test("格式恒为 8位日期-6位时分秒", () => {
    expect(nowStamp(new Date(2026, 5, 20, 14, 35, 22))).toBe("20260620-143522");
    expect(nowStamp(new Date(2026, 0, 1, 0, 0, 0))).toBe("20260101-000000");
  });
});

describe("isValidStamp(形 + 历双验)", () => {
  test("真实日历时间 → 通过", () => {
    expect(isValidStamp("20260620-143522")).toBe(true);
    expect(isValidStamp("20240229-000000")).toBe(true); // 闰年 2 月 29 合法
  });
  test("形对历错 → 拒(Date 归一化后对不上原串)", () => {
    expect(isValidStamp("20261332-147099")).toBe(false); // 13 月 32 日 14:70:99
    expect(isValidStamp("20250229-000000")).toBe(false); // 平年无 2 月 29
    expect(isValidStamp("99999999-999999")).toBe(false);
  });
  test("形错 → 拒", () => {
    expect(isValidStamp("20260620")).toBe(false);
    expect(isValidStamp("20260605T120000")).toBe(false);
  });
});

// ── 越界判定(合并门 + commit-msg 闸共用) ──
describe("withinScope", () => {
  test("精确匹配 + 目录前缀(尾随 /)都算界内", () => {
    expect(withinScope(["a.ts", "src/x/y.ts"], ["a.ts", "src/"])).toEqual([]);
  });
  test("界外文件逐个点名", () => {
    expect(withinScope(["a.ts", "b.ts", "lib/z.ts"], ["a.ts"])).toEqual(["b.ts", "lib/z.ts"]);
  });
  test("不带尾随 / 的条目不当目录用(src 不覆盖 src/x.ts)", () => {
    expect(withinScope(["src/x.ts"], ["src"])).toEqual(["src/x.ts"]);
  });
});
