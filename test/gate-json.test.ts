// gate-json.test.ts — sf-phase-gate `--json` 输出的表达能力。
// 产物引用走 ## Artifacts 结构化 JSON 清单;纯函数单测 + spawn golden(三态 × 带/不带 --json)。
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verdictToExit, buildContext, parseArtifacts } from "../bin/sf-phase-gate.ts";
import { presentSections } from "../lib/sections.ts";

const BIN = join(import.meta.dir, "..", "bin", "sf-phase-gate.ts");

function tmpDoc(body: string): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), "sf-phase-gate-json-"));
  const path = join(dir, "design.md");
  writeFileSync(path, body, "utf8");
  return { dir, path };
}

// 已审 + Scenarios 段 + Artifacts JSON 清单(带 frontmatter,新 schema)
const REVIEWED = `---
status: implemented
type: feature
verdicts: {implement: accepted}
artifacts: {scenarios: x-scenarios.md, tasks: null}
---
# Design: x
## Approach Assessment
ok
## Scenarios
declared
## Artifacts
\`\`\`json
{ "scenarios": "x-scenarios.md" }
\`\`\`
`;
// Artifacts 段在但 JSON 围栏损坏(SC-5, frontmatter 里 artifacts 也无效)
const REVIEWED_BAD_JSON = `---
status: implemented
type: feature
verdicts: {implement: accepted}
artifacts: {}
---
# Design: x
## Approach Assessment
ok
## Scenarios
declared
## Artifacts
\`\`\`json
{ not valid json
\`\`\`
`;
const BARE = `# Design: x\n## Problem & Direction\nx\n`;

async function run(args: string[]): Promise<{ code: number; out: string; err: string }> {
  const proc = Bun.spawn(["bun", BIN, ...args], { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(proc.stdout).text();
  const err = await new Response(proc.stderr).text();
  const code = await proc.exited;
  return { code, out: out.trim(), err: err.trim() };
}

// ── 纯函数:section id 集(SC-2/SC-6) ──
describe("presentSections (SC-2/SC-6)", () => {
  test("返回存在段的小写-连字符 id", () => {
    const ids = presentSections(REVIEWED);
    expect(ids).toContain("approach-assessment");
    expect(ids).toContain("scenarios");
  });
  test("每个 id 都是小写-连字符,绝不含 '## '", () => {
    for (const id of presentSections(REVIEWED)) {expect(id).toMatch(/^[a-z][a-z0-9-]*$/);}
  });
});

// ── 纯函数:## Artifacts JSON 清单解析(SC-4/SC-5) ──
describe("parseArtifacts (SC-4/SC-5)", () => {
  test("清单存在 → 返回结构化对象", () => {
    expect(parseArtifacts(REVIEWED)).toEqual({ scenarios: "x-scenarios.md" });
  });
  test("没有 ## Artifacts 段 → null", () => {
    expect(parseArtifacts(BARE)).toBeNull();
  });
  test("段在但 JSON 损坏 → null(SC-5)", () => {
    expect(parseArtifacts(REVIEWED_BAD_JSON)).toBeNull();
  });
});

// ── 纯函数:buildContext(SC-2/SC-5/SC-6) ──
describe("buildContext (SC-2/SC-5/SC-6)", () => {
  test("PASS:字段齐、scenariosFile 来自清单、tasksSource=null(无键)、warnings 空", () => {
    const ctx = buildContext("implement", REVIEWED, true);
    expect(ctx.verdict).toBe("PASS");
    expect(ctx.scenariosFile).toBe("x-scenarios.md");
    expect(ctx.tasksSource).toBeNull();
    expect(ctx.warnings).toEqual([]);
    expect(Object.keys(ctx)).toEqual(["verdict", "sections", "scenariosFile", "tasksSource", "warnings"]);
  });
  test("SC-5:Artifacts 缺 → scenariosFile=null(tasksSource 也是 null),verdict 不受影响", () => {
    const ctx = buildContext("implement", REVIEWED_BAD_JSON, true);
    expect(ctx.scenariosFile).toBeNull();
    expect(ctx.tasksSource).toBeNull();
    expect(ctx.verdict).toBe("PASS"); // status=implemented(rank≥scenarios-ready),判据走 status 单调序
  });
  test("SC-6:verdict 全大写闭集", () => {
    expect(buildContext("implement", REVIEWED, true).verdict).toBe("PASS");
    expect(buildContext("implement", BARE, true).verdict).toBe("FAIL");
  });
});

// ── golden:三态 × 带/不带 --json(SC-1/SC-2/SC-3/SC-7) ──
describe("golden: PASS (SC-1/SC-2)", () => {
  test("不带 --json → exit 0, stdout 空, stderr 空", async () => {
    const { dir, path } = tmpDoc(REVIEWED);
    try {
      const r = await run(["implement", path, "--code"]);
      expect(r.code).toBe(0);
      expect(r.out).toBe("");
      expect(r.err).toBe("");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test("带 --json → exit 0, stdout JSON(verdict PASS + scenariosFile), stderr 空", async () => {
    const { dir, path } = tmpDoc(REVIEWED);
    try {
      const r = await run(["implement", path, "--code", "--json"]);
      expect(r.code).toBe(0);
      const j = JSON.parse(r.out);
      expect(j.verdict).toBe("PASS");
      expect(j.scenariosFile).toBe("x-scenarios.md");
      expect(r.err).toBe("");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("golden: FAIL (SC-1/SC-2/SC-3)", () => {
  test("不带 --json → exit 1, 人类 prompt 在 stdout", async () => {
    const { dir, path } = tmpDoc(BARE);
    try {
      const r = await run(["implement", path]);
      expect(r.code).toBe(1);
      expect(r.out.length).toBeGreaterThan(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test("带 --json → exit 1, stdout JSON(verdict FAIL), prompt 落 stderr", async () => {
    const { dir, path } = tmpDoc(BARE);
    try {
      const r = await run(["implement", path, "--json"]);
      expect(r.code).toBe(1);
      expect(JSON.parse(r.out).verdict).toBe("FAIL");
      expect(r.err.length).toBeGreaterThan(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("golden: doc-unreadable (SC-1/SC-3)", () => {
  test("不带 --json → exit 2", async () => {
    const r = await run(["implement", "/no/such/design.md"]);
    expect(r.code).toBe(2);
  });
  test("带 --json → exit 2 + stdout 最小错误 JSON", async () => {
    const r = await run(["implement", "/no/such/design.md", "--json"]);
    expect(r.code).toBe(2);
    expect(JSON.parse(r.out)).toEqual({ verdict: "ERROR", error: { code: "doc-unreadable" } });
  });
});

// ── 退出码不受 --json 影响(SC-3) ──
describe("exit codes independent of --json (SC-3)", () => {
  test("verdictToExit 仍 PASS→0 / FAIL→1", () => {
    expect(verdictToExit("PASS")).toBe(0);
    expect(verdictToExit("FAIL")).toBe(1);
  });
});
