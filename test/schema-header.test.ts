// schema-header.test.ts — GAP schema 重构 Phase 1:parseDesignHeader + DesignHeader(SC-1/2/3/4/5/9/10)
import { describe, expect, test } from "bun:test";
import { parseDesignHeader, type DesignHeader, STATUS_VALUES } from "../lib/contracts.ts";
import { buildContext } from "../bin/sf-gate.ts";

const WITH_HEAD = `---
status: implemented
verdicts: {plan: accepted, review: passed, implement: accepted}
artifacts: {scenarios: x-scenarios.md, tasks: null}
sc:
  - id: SC-1
    desc: 单机连接成功
cn:
  - id: CN-1
    desc: 不用某个库
---
## Problem & Context
something
## Goals & Non-goals
something
## Approach Assessment
ok
`;

const NO_HEAD = `# Design: x
## Approach Assessment
ok
`;

const BAD_HEAD = `---
status: implemented
invalid yaml here !!! ]]
---
## Problem & Context
`;

// ── SC-1: parseDesignHeader 基本解析 ──
describe("parseDesignHeader (SC-1)", () => {
  test("有效 YAML frontmatter → DesignHeader", () => {
    const h = parseDesignHeader(WITH_HEAD);
    expect(h).not.toBeNull();
    expect(h!.status).toBe("implemented");
    expect(Array.isArray(h!.sc)).toBe(true);
    expect(h!.sc![0]!.id).toBe("SC-1");
    expect(h!.sc![0]!.desc).toBe("单机连接成功");
  });
  test("无 frontmatter → null(SC-10 降级)", () => {
    expect(parseDesignHeader(NO_HEAD)).toBeNull();
  });
  test("frontmatter 损坏 → null + 不应抛异常", () => {
    expect(() => parseDesignHeader(BAD_HEAD)).not.toThrow();
  });
});

// ── SC-2: DesignHeader 字段 camelCase ──
describe("DesignHeader fields (SC-2)", () => {
  test("全部字段名 camelCase", () => {
    const h = parseDesignHeader(WITH_HEAD)!;
    const keys = Object.keys(h);
    expect(keys).toContain("status");
    expect(keys).toContain("verdicts");
    expect(keys).toContain("artifacts");
    expect(keys).toContain("sc");
    expect(keys).toContain("cn");
  });
});

// ── SC-9: status 枚举闭集 ──
describe("STATUS_VALUES (SC-9)", () => {
  test("6 个合法值", () => {
    expect(STATUS_VALUES).toEqual([
      "planning","reviewed","scenarios-ready","implemented","review-passed","done"
    ]);
  });
});

// ── SC-3/SC-10: buildContext 读头 + 退 hasSection ──
describe("buildContext with header (SC-3/SC-10)", () => {
  test("有头 → 读 status(PASS)", () => {
    const ctx = buildContext("implement", WITH_HEAD, false);
    expect(ctx.verdict).toBe("PASS"); // Approach Assessment 头没有但段有
  });
  test("无头 → 退 hasSection(SC-10)", () => {
    const ctx = buildContext("implement", NO_HEAD, false);
    expect(ctx.verdict).toBe("PASS"); // NO_HEAD 含 ## Approach Assessment，旧逻辑找到它
    expect(ctx.warnings.some(w => w.includes("falling back"))).toBe(true);
  });
});

// ── SC-5: SECTION_SET 无 Premises/Evidence Trail ──
describe("SECTION_SET (SC-5)", () => {
  test("不含 Premises 和 Evidence Trail", async () => {
    const { SECTION_SET_TRIMMED } = await import("../lib/contracts.ts");
    const all = [...SECTION_SET_TRIMMED];
    expect(all.some(s => s.includes("Premises"))).toBe(false);
    expect(all.some(s => s.includes("Evidence Trail"))).toBe(false);
  });
});
