// header-set.test.ts — upsertYamlHeader + sf-header-set bin 命令
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { upsertYamlHeader, parseDesignHeader, STATUS_VALUES } from "../lib/design-header.ts";

const BIN = join(import.meta.dir, "..", "bin", "sf-header-set.ts");

const EXISTING = `---
status: planning
type: feature
verdicts: {}
artifacts: {}
sc:
  - id: SC-1
    desc: test
---
## Problem & Context
hello
`;

const NO_HEADER = `# Design: x
## Problem & Context
no header here
`;

// ── 纯函数:upsertYamlHeader ──
describe("upsertYamlHeader", () => {
  test("更新已有字段 status → 新值", () => {
    const r = upsertYamlHeader(EXISTING, { status: "implemented" });
    expect(parseDesignHeader(r)!.status).toBe("implemented");
    // 其他字段不动
    expect(parseDesignHeader(r)!.sc[0]!.id).toBe("SC-1");
    // 正文不动
    expect(r).toContain("## Problem & Context");
    expect(r).toContain("hello");
  });

  test("新增 verdicts 键", () => {
    const r = upsertYamlHeader(EXISTING, { verdicts: { plan: "accepted" } } as any);
    expect(parseDesignHeader(r)!.verdicts["plan"]).toBe("accepted");
  });

  test("无头文档 → 创建头 + 保留正文", () => {
    const r = upsertYamlHeader(NO_HEADER, { status: "planning" });
    expect(parseDesignHeader(r)!.status).toBe("planning");
    expect(r).toContain("no header here");
    expect(r).toContain("## Problem & Context");
  });

  test("字段名非法 → 抛错,不产出损坏文档", () => {
    expect(() => upsertYamlHeader(EXISTING, { bogus: "x" } as any)).toThrow();
  });

  // 有 frontmatter 但解析失败(如非法 status)→ 抛错,绝不静默重建丢掉 sc/verdicts
  test("坏头(有 frontmatter 但 parse 失败)→ 抛错,不静默重建", () => {
    const BAD = `---\nstatus: bogus\ntype: feature\nsc:\n  - id: SC-1\n    desc: keep me\n---\n## Problem & Context\nbody\n`;
    expect(() => upsertYamlHeader(BAD, { status: "reviewed" })).toThrow();
  });
});

// ── bin 命令:sf-header-set ──
describe("sf-header-set command", () => {
  async function run(args: string[]): Promise<{ code: number; out: string; err: string }> {
    const proc = Bun.spawn(["bun", BIN, ...args], { stdout: "pipe", stderr: "pipe" });
    const out = await new Response(proc.stdout).text();
    const err = await new Response(proc.stderr).text();
    const code = await proc.exited;
    return { code, out: out.trim(), err: err.trim() };
  }

  test("设置 status → exit 0,文档头被更新", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sf-hdr-"));
    const path = join(dir, "design.md");
    writeFileSync(path, EXISTING, "utf8");
    try {
      const r = await run(["status", path, "implemented"]);
      expect(r.code).toBe(0);
      const updated = readFileSync(path, "utf8");
      expect(parseDesignHeader(updated)!.status).toBe("implemented");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("非法 status 值 → exit 1,文档不改", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sf-hdr-"));
    const path = join(dir, "design.md");
    writeFileSync(path, EXISTING, "utf8");
    try {
      const r = await run(["status", path, "bogus"]);
      expect(r.code).toBe(1);
      const unchanged = readFileSync(path, "utf8");
      expect(parseDesignHeader(unchanged)!.status).toBe("planning"); // 没动
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

// ── upsertYamlHeader 不得吞标题/元信息(plan 写的 doc 形如 标题+元信息+## 段) ──
describe("I5: upsertYamlHeader preserves title + metadata", () => {
  const FRESH_DOC = `# Design: my title
**Author:** wjq  **Type:** refactor
**Session:** #1

## Problem & Context
body text
`;
  test("无头文档盖 status → 标题/元信息/正文全保留", () => {
    const r = upsertYamlHeader(FRESH_DOC, { status: "planning" });
    expect(r).toContain("# Design: my title");        // 标题不丢
    expect(r).toContain("**Author:** wjq");           // 元信息不丢
    expect(r).toContain("**Session:** #1");
    expect(r).toContain("## Problem & Context");       // 正文不丢
    expect(r).toContain("body text");
    expect(parseDesignHeader(r)!.status).toBe("planning"); // 头也对
  });
  test("已有头的文档更新 → 标题仍在(幂等不丢)", () => {
    const once = upsertYamlHeader(FRESH_DOC, { status: "planning" });
    const twice = upsertYamlHeader(once, { status: "reviewed" });
    expect(twice).toContain("# Design: my title");
    expect(twice).toContain("**Author:** wjq");
    expect(parseDesignHeader(twice)!.status).toBe("reviewed");
  });
});
