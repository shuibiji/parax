/**
 * @fileoverview 共享契约纯函数测试:需求号构造 / jsonl 解析 / 门禁判决枚举 / 冻结段名集。
 * 纯函数 → Then = 返回值 / 抛异常,可直接断言。
 */
import { describe, expect, test } from "bun:test";
import { buildPlanId, getLatestPlanId, latestPlanForBranch } from "../bin/plan.ts";
import { analyzeDiff } from "../bin/diff-scope.ts";
import { isPlanId, sanitizeBranch, planBranch } from "../lib/paths.ts";
import { parseJsonlLines } from "../lib/fs.ts";
import { PLAN_SECTIONS } from "../bin/plan.ts";
import { normalizeFindings, normalizeChecklists } from "../bin/journal.ts";

describe("buildPlanId", () => {
  const base = { user: "wjq", branch: "async-export", datetime: "20260620-143022" };

  test("全槽在场 → {USER}-{BRANCH}-{YYYYMMDD}-{HHMMSS}", () => {
    expect(buildPlanId(base)).toBe("wjq-async-export-20260620-143022");
  });
  test("产出必过计划号校验(构造器与校验器同住一个真相)", () => {
    expect(isPlanId(buildPlanId(base))).toBe(true);
  });
  test("无 type 字段——计划号不分类型", () => {
    const result = buildPlanId({ user: "wjq", branch: "my-feature", datetime: "20260620-143022" });
    expect(result).toBe("wjq-my-feature-20260620-143022");
    expect(isPlanId(result)).toBe(true);
  });
  test("branch 必填(缺或格式非法→拒)", () => {
    expect(() => buildPlanId({ ...base, branch: "" })).toThrow(/branch/);
    expect(() => buildPlanId({ ...base, branch: "Bad Branch" })).toThrow(/branch/);
  });
  test("datetime 强制 YYYYMMDD-HHMMSS(全局时间规约)", () => {
    expect(() => buildPlanId({ ...base, datetime: "20260605T001500" })).toThrow(/datetime/);
    expect(() => buildPlanId({ ...base, datetime: "20260620" })).toThrow(/datetime/);
  });
  test("USER 槽消毒:内部 -/空白/斜杠 → _;空/全非法 → anon;全小写", () => {
    expect(buildPlanId({ ...base, user: "w-jq" })).toBe("w_jq-async-export-20260620-143022");
    expect(buildPlanId({ ...base, user: "a b/c" })).toBe("a_b_c-async-export-20260620-143022");
    expect(buildPlanId({ ...base, user: "" })).toBe("anon-async-export-20260620-143022");
  });
});

describe("getLatestPlanId", () => {
  test("空 → null", () => {
    expect(getLatestPlanId([])).toBeNull();
  });
  test("剔除非法夹名,只认合法计划号", () => {
    expect(getLatestPlanId(["learnings.jsonl", "random", "wjq-a-20260101-100000"]))
      .toBe("wjq-a-20260101-100000");
  });
  test("多个 → 取末段 datetime 最新(跨不同 branch 也按时间,不按名字序)", () => {
    const got = getLatestPlanId([
      "wjq-zzz-20260101-100000",
      "wjq-aaa-20260103-090000",
      "wjq-mmm-20260102-235959",
    ]);
    expect(got).toBe("wjq-aaa-20260103-090000");
  });
});

describe("sanitizeBranch", () => {
  test("已是小写 kebab → 原样", () => {
    expect(sanitizeBranch("add-auth")).toBe("add-auth");
  });
  test("斜杠/大写 → 小写 kebab(feature/Auth → feature-auth)", () => {
    expect(sanitizeBranch("feature/Auth")).toBe("feature-auth");
  });
  test("下划线/连续非安全字符 → 单个 -;首尾 - 去掉", () => {
    expect(sanitizeBranch("JIRA-123_fix")).toBe("jira-123-fix");
    expect(sanitizeBranch("/wip//x/")).toBe("wip-x");
  });
  test("空/全非安全 → unknown", () => {
    expect(sanitizeBranch("")).toBe("unknown");
    expect(sanitizeBranch("///")).toBe("unknown");
  });
  test("规整结果恒能进计划号(与定位侧同函数,保证可比)", () => {
    const id = `wjq-${sanitizeBranch("feature/Auth")}-20260101-100000`;
    expect(isPlanId(id)).toBe(true);
  });
});

describe("planBranch", () => {
  test("取 BRANCH 段(含连字符的分支也完整取出)", () => {
    expect(planBranch("wjq-async-export-20260620-143022")).toBe("async-export");
    expect(planBranch("wjq-a-20260101-100000")).toBe("a");
    expect(planBranch("wjq-feature-x-20260101-100000")).toBe("feature-x");
  });
  test("非法计划号 → null", () => {
    expect(planBranch("not-a-plan")).toBeNull();
    expect(planBranch("")).toBeNull();
  });
});

describe("latestPlanForBranch", () => {
  const names = [
    "wjq-auth-20260101-100000",
    "wjq-auth-20260103-090000",
    "wjq-cache-20260105-080000",
  ];
  test("只在该分支内取最新(忽略别的分支更新的)", () => {
    expect(latestPlanForBranch(names, "auth")).toBe("wjq-auth-20260103-090000");
  });
  test("该分支无计划 → null", () => {
    expect(latestPlanForBranch(names, "nope")).toBeNull();
  });
});

describe("analyzeDiff", () => {
  test("空 diff → 空 stack 空 scope", () => {
    const r = analyzeDiff([], [], [], 0);
    expect(r.stacks).toEqual([]);
    expect(r.scopes).toEqual([]);
  });
  test("package.json+前端文件 → node+frontend", () => {
    const r = analyzeDiff(
      ["src/App.tsx", "src/components/Header.tsx"],
      ["package.json", "README.md"],
      [], 120,
    );
    expect(r.stacks).toContain("node");
    expect(r.scopes).toContain("frontend");
    expect(r.diffLines).toBe(120);
  });
  test("go.mod+后端文件 → go+backend", () => {
    const r = analyzeDiff(
      ["internal/handler/user.go", "internal/service/auth.go"],
      ["go.mod", "go.sum", "README.md"],
      [], 85,
    );
    expect(r.stacks).toContain("go");
    expect(r.scopes).toContain("backend");
    expect(r.scopes).toContain("auth");
  });
  test("全项目源码后缀兜底(根无构建文件,靠 projectFiles 推 stack)", () => {
    const r = analyzeDiff(
      ["src/main.go", "cmd/root.go"],
      [],                                   // 根无任何构建文件
      ["src/main.go", "cmd/root.go", "go.mod", "go.sum"],
      60,
    );
    expect(r.stacks).toContain("go");
  });
  test("auth 文件名 + 后端后缀(非前端) → auth+backend", () => {
    const r = analyzeDiff(["src/handler/auth.ts"], ["package.json"], [], 30);
    expect(r.scopes).toContain("auth");
    expect(r.scopes).toContain("backend");
  });
  test("migration SQL + 测试文件 → db+tests", () => {
    const r = analyzeDiff(
      ["migrations/001_init.sql", "src/__tests__/auth.test.ts"],
      ["package.json"], [], 200,
    );
    expect(r.scopes).toContain("db");
    expect(r.scopes).toContain("tests");
    expect(r.diffLines).toBe(200);
  });
  test("proto 文件 → api scope", () => {
    const r = analyzeDiff(["api/hello.proto"], ["go.mod"], [], 10);
    expect(r.scopes).toContain("api");
  });
  test("testFrameworks:根有 jest.config → 检测到 jest", () => {
    const r = analyzeDiff(["src/app.ts"], ["package.json","jest.config.ts"], [], 5);
    expect(r.testFrameworks).toContain("jest");
  });
});

describe("parseJsonlLines", () => {
  test("empty content → empty", () => {
    expect(parseJsonlLines("")).toEqual({ records: [], warnings: [] });
  });
  test("malformed line skipped, rest returned, warning names the line", () => {
    const r = parseJsonlLines('{"a":1}\n{not valid\n{"b":2}');
    expect(r.records).toEqual([{ a: 1 }, { b: 2 }]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain("2");
  });
});

describe("decisions findings", () => {
  test("保留合法 finding 动作,用于跨评审跳过项去重", () => {
    expect(normalizeFindings([
      { fingerprint: "src/a.ts:12:correctness", action: "skipped", file: "src/a.ts" },
      { fingerprint: "src/b.ts:9:testing", action: "fixed", file: "src/b.ts" },
      { fingerprint: "src/c.ts:3:security", action: "auto-fixed", file: "src/c.ts" },
    ])).toEqual([
      { fingerprint: "src/a.ts:12:correctness", action: "skipped", file: "src/a.ts" },
      { fingerprint: "src/b.ts:9:testing", action: "fixed", file: "src/b.ts" },
      { fingerprint: "src/c.ts:3:security", action: "auto-fixed", file: "src/c.ts" },
    ]);
  });

  test("丢弃坏 finding,避免坏日志污染跨评审去重", () => {
    expect(normalizeFindings([
      { fingerprint: "src/a.ts:12:correctness", action: "skipped", file: "src/a.ts" },
      { fingerprint: "src/b.ts:9:testing", action: "ignored", file: "src/b.ts" },
      { fingerprint: "src/c.ts:3:security", action: "fixed" },
      null,
      "bad",
    ])).toEqual([
      { fingerprint: "src/a.ts:12:correctness", action: "skipped", file: "src/a.ts" },
    ]);
  });
});
describe("decisions checklists", () => {
  test("保留合法审查清单条目,落进 review 记录备查", () => {
    expect(normalizeChecklists({
      security: { dispatched: true, findings: 1, critical: 1, informational: 0 },
      testing: { dispatched: true, findings: 0 },
      correctness: { dispatched: false },
    })).toEqual({
      security: { dispatched: true, findings: 1, critical: 1, informational: 0 },
      testing: { dispatched: true, findings: 0 },
      correctness: { dispatched: false },
    });
  });

  test("丢弃 dispatched 缺失的条目与非法值,不污染 review 记录", () => {
    expect(normalizeChecklists({
      security: { dispatched: true, findings: 1 },
      bad: { findings: 3 },
      alsoBad: null,
      alsoBad2: "string",
    })).toEqual({
      security: { dispatched: true, findings: 1 },
    });
  });

  test("全坏 → undefined,空对象也走不污染逻辑", () => {
    expect(normalizeChecklists(null)).toBeUndefined();
    expect(normalizeChecklists("bad")).toBeUndefined();
    expect(normalizeChecklists([])).toBeUndefined();
    expect(normalizeChecklists({})).toBeUndefined();
  });
});

describe("sections", () => {
  test("回填段(Implementation Notes / Code Review / Retrospective)不在集内", () => {
    expect(PLAN_SECTIONS.has("## Implementation Notes")).toBe(false);
    expect(PLAN_SECTIONS.has("## Code Review")).toBe(false);
    expect(PLAN_SECTIONS.has("## Retrospective")).toBe(false);
  });
  test("Problem Statement 在集内(目标融入此段,验收归 scenarios 无独立段)", () => {
    expect(PLAN_SECTIONS.has("## Problem Statement")).toBe(true);
    expect(PLAN_SECTIONS.has("## Success Criteria")).toBe(false);
    expect(PLAN_SECTIONS.has("## Goals & Non-goals")).toBe(false);
  });
});
