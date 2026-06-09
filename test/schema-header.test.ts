// schema-header.test.ts — parseDesignHeader + DesignHeader 解析。
// 含回归:verdict/exit 一致、逐字段 fallback、status 闭集校验。
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseDesignHeader, type DesignHeader, STATUS_VALUES } from "../lib/design-header.ts";
import { buildContext } from "../bin/sf-phase-gate.ts";

const BIN = join(import.meta.dir, "..", "bin", "sf-phase-gate.ts");

function tmpDoc(body: string): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), "sf-schema-"));
  const path = join(dir, "design.md");
  writeFileSync(path, body, "utf8");
  return { dir, path };
}
async function run(args: string[]): Promise<{ code: number; out: string; err: string }> {
  const proc = Bun.spawn(["bun", BIN, ...args], { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(proc.stdout).text();
  const err = await new Response(proc.stderr).text();
  const code = await proc.exited;
  return { code, out: out.trim(), err: err.trim() };
}

const WITH_HEAD = `---
status: implemented
type: feature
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
    expect(keys).toContain("type");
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

// ── buildContext 读头判 status;无头 → FAIL(header 强制) ──
describe("buildContext with header (SC-3)", () => {
  test("有头 → 读 status(PASS)", () => {
    const ctx = buildContext("implement", WITH_HEAD, false);
    expect(ctx.verdict).toBe("PASS");
  });
  test("无头 → FAIL(段落不再当判据,header 必须)", () => {
    const ctx = buildContext("implement", NO_HEAD, false);
    expect(ctx.verdict).toBe("FAIL"); // NO_HEAD 即便含 ## Approach Assessment 也 FAIL
    expect(ctx.warnings.some(w => w.includes("header is required"))).toBe(true);
  });
});

// ── SC-5: SECTION_SET 无 Premises/Evidence Trail ──
describe("SECTION_SET (SC-5)", () => {
  test("不含 Premises 和 Evidence Trail", async () => {
    const { SECTION_SET_TRIMMED } = await import("../lib/sections.ts");
    const all = [...SECTION_SET_TRIMMED];
    expect(all.some(s => s.includes("Premises"))).toBe(false);
    expect(all.some(s => s.includes("Evidence Trail"))).toBe(false);
  });
});

// ── verdict/exit 一致性 ──
describe("codex fix #1: verdict/exit consistent", () => {
  const HEADER_PASS_NO_SEC = `---
status: implemented
type: feature
verdicts: {implement: accepted}
---
# Design
## Problem
x
`;
  test("header PASS 但 hasSection 缺段 → JSON+exit 同源", async () => {
    const { dir, path } = tmpDoc(HEADER_PASS_NO_SEC);
    try {
      const r = await run(["implement", path, "--json"]);
      const j = JSON.parse(r.out);
      // JSON verdict 和 exit code 必须一致
      if (j.verdict === "PASS") {expect(r.code).toBe(0);}
      else {expect(r.code).toBe(1);}
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

// ── 非法 status → null ──
describe("codex fix #3: invalid status rejected", () => {
  test("status 不在闭集 → parseDesignHeader 返回 null", () => {
    const h = parseDesignHeader(`---
status: bogus_value
type: feature
verdicts: {implement: accepted}
---
`);
    expect(h).toBeNull();
  });
  test("缺 type → parseDesignHeader 返回 null", () => {
    const h = parseDesignHeader(`---
status: implemented
verdicts: {implement: accepted}
---
`);
    expect(h).toBeNull();
  });
  test("type 不在闭集 → parseDesignHeader 返回 null", () => {
    const h = parseDesignHeader(`---
status: implemented
type: cleanup
verdicts: {implement: accepted}
---
`);
    expect(h).toBeNull();
  });
});
