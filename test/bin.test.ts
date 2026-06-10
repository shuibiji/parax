// bin.test.ts — P1 bin 命令层测试(SC-1/2/3/4/7/8)。
// 每个命令用 Bun.spawn 真起进程,断退出码 + stdout。
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { verdictToExit } from "../bin/sf-phase-gate.ts";

/** 某 slug 的运行期项目目录(与 paths.ts 同根),用于 P3 落盘断言 + 清理。 */
const projDir = (slug: string): string => join(homedir(), ".strictest-father", "projects", slug);

/** bin 命令绝对路径(import.meta.dir = test/,上溯到 bin/)。 */
const ROOT = join(import.meta.dir, "..");
// 脚本路径解析:skills/ 打头走项目根,其余走 bin/。
function pathTo(f: string): string {
  return f.startsWith("skills/") ? join(ROOT, f) : join(ROOT, "bin", f);
}

/** 起一个 bin 子进程,收集 stdout + 退出码。 */
async function run(file: string, args: string[]): Promise<{ code: number; out: string }> {
  const proc = Bun.spawn(["bun", pathTo(file), ...args], { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(proc.stdout).text();
  const code = await proc.exited;
  return { code, out: out.trim() };
}

describe("bin/sf-phase-gate verdictToExit (S3.3)", () => {
  test("PASS→0, FAIL→1", () => {
    expect(verdictToExit("PASS")).toBe(0);
    expect(verdictToExit("FAIL")).toBe(1);
  });
});

describe("bin/sf-slug (S4.1/S4.2)", () => {
  test("git URL → owner-repo", async () => {
    const { code, out } = await run("sf-slug.ts", ["git@github.com:owner/repo.git"]);
    expect(code).toBe(0);
    expect(out).toBe("owner-repo");
  });
  test("empty → unknown", async () => {
    const { out } = await run("sf-slug.ts", [""]);
    expect(out).toBe("unknown");
  });
});

describe("bin/sf-artifact-name (S2.2)", () => {
  test("design-docs slots → {user}-{branch}-{type}-{datetime}.md", async () => {
    const { code, out } = await run("sf-artifact-name.ts", ["design-docs", "wjq", "feat", "20260605T120000"]);
    expect(code).toBe(0);
    expect(out).toBe("wjq-feat-design-docs-20260605T120000.md");
  });
  test("illegal type → non-zero exit", async () => {
    const { code } = await run("sf-artifact-name.ts", ["report", "wjq", "feat", "20260605T120000"]);
    expect(code).not.toBe(0);
  });
});

describe("bin/sf-phase-gate (S3.1/S3.2)", () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-phase-gate-"));
  const withScen = join(dir, "ok.md");
  const noScen = join(dir, "missing.md");
  const headless = join(dir, "headless.md");
  // 判据走 YAML 头的 status:scenarios-ready 才满足 implement(code) 门禁
  writeFileSync(withScen, "---\nstatus: scenarios-ready\ntype: feature\nverdicts: {}\nartifacts: {}\n---\n## Approach Assessment\nx\n");
  writeFileSync(noScen, "---\nstatus: reviewed\ntype: feature\nverdicts: {}\nartifacts: {}\n---\n## Approach Assessment\nx\n");
  writeFileSync(headless, "## Approach Assessment\nx\n## Scenarios\ny\n"); // 无头

  test("implement code=true, status=scenarios-ready → exit 0", async () => {
    const { code } = await run("sf-phase-gate.ts", ["implement", withScen, "--code"]);
    expect(code).toBe(0);
  });
  test("implement code=true, status=reviewed(场景未就绪)→ exit 1", async () => {
    const { code } = await run("sf-phase-gate.ts", ["implement", noScen, "--code"]);
    expect(code).toBe(1);
  });
  test("无头文档(即便有段落)→ exit 1(header 强制)", async () => {
    const { code } = await run("sf-phase-gate.ts", ["implement", headless, "--code"]);
    expect(code).toBe(1);
  });

  // track 驱动 code-ness:非代码文档无需 --code、无需场景即可过 implement 门禁
  const nonCode = join(dir, "noncode.md");
  writeFileSync(nonCode, "---\nstatus: reviewed\ntype: feature\ntrack: non-code\nverdicts: {}\nartifacts: {}\n---\n## Approach Assessment\nx\n");
  test("implement track=non-code, status=reviewed, 无 --code → exit 0(非代码不需场景)", async () => {
    const { code } = await run("sf-phase-gate.ts", ["implement", nonCode]);
    expect(code).toBe(0);
  });
  test("implement track=non-code 但 --code override → exit 1(强制代码路径需场景)", async () => {
    const { code } = await run("sf-phase-gate.ts", ["implement", nonCode, "--code"]);
    expect(code).toBe(1);
  });
});

// ── P2:确定性评审命令 ───────────────────────────────────────────────────
describe("bin/sf-code-detect (SC-2)", () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-code-detect-"));
  const codeDoc = join(dir, "code.md");
  const writeDoc = join(dir, "write.md");
  writeFileSync(codeDoc, "Build a TypeScript function and API endpoint with tests.\n");
  writeFileSync(writeDoc, "Write the blog post copy and documentation prose for readers.\n");
  test("code-bearing doc → code:true", async () => {
    const { code, out } = await run("sf-code-detect.ts", [codeDoc]);
    expect(code).toBe(0);
    expect(JSON.parse(out).code).toBe(true);
  });
  test("missing file → exit 2 (distinct from gate FAIL=1)", async () => {
    expect((await run("sf-code-detect.ts", ["/no/such/path.md"])).code).toBe(2);
  });
});

describe("bin/sf-scenario-validate (SC-2)", () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-scv-"));
  const ok = join(dir, "ok.md");
  const bad = join(dir, "bad.md");
  writeFileSync(ok, "### S1.1: t\n| Traces | SC-1 |\n|--|--|\nGiven a\nWhen b\nThen c\n");
  writeFileSync(bad, "### S1.1: t\n| Traces | SC-1 |\n|--|--|\nGiven a\nThen c\n");
  test("valid scenarios → exit 0", async () => {
    expect((await run("sf-scenario-validate.ts", [ok])).code).toBe(0);
  });
  test("missing When → exit 1", async () => {
    expect((await run("sf-scenario-validate.ts", [bad])).code).toBe(1);
  });
});

describe("bin/sf-trace-coverage (SC-2)", () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-cov-"));
  const doc = join(dir, "d.md");
  const scen = join(dir, "s.md");
  writeFileSync(doc, "## Success Criteria\n- **SC-1**: a\n- **SC-2**: b\n## Constraints\n");
  writeFileSync(scen, "### S1\n| Traces | SC-1 |\n|--|--|\nGiven x\nWhen y\nThen z\n");
  test("reports covered + uncovered", async () => {
    const { code, out } = await run("sf-trace-coverage.ts", [doc, scen]);
    expect(code).toBe(0);
    const r = JSON.parse(out);
    expect(r.covered).toContain("SC-1");
    expect(r.uncovered).toContain("SC-2");
  });
});

describe("bin/sf-diff-scope (SC-2)", () => {
  test("bad base → empty file set → all-false scope", async () => {
    const { code, out } = await run("sf-diff-scope.ts", ["nonexistent-ref-xyz"]);
    expect(code).toBe(0);
    expect(JSON.parse(out).frontend).toBe(false);
  });
});

describe("bin/sf-tasks-aggregate (SC-2)", () => {
  test("no input files → empty array", async () => {
    const { code, out } = await run("sf-tasks-aggregate.ts", []);
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual([]);
  });
});

describe("bin/sf-routing-block (SC-12)", () => {
  test("prints namespaced routing block", async () => {
    const { code, out } = await run("sf-routing-block.ts", []);
    expect(code).toBe(0);
    expect(out).toContain("## Skill routing");
    expect(out).toContain("/strictest-father:plan");
    expect(out).toContain("/strictest-father:case-review");
  });
});

// ── P3:存储/查询命令 ────────────────────────────────────────────────────
describe("bin/sf-timeline-log (SC-8/S8.1/S8.2)", () => {
  const slug = `test-sf-tl-${process.pid}`;
  afterAll(() => rmSync(projDir(slug), { recursive: true, force: true }));

  test("valid gate-event → file gains a line, event=gate-event", async () => {
    const rec = JSON.stringify({ ts: "2026-06-05T00:00:00Z", event: "gate-event", branch: "b", decisions: "d", remaining: "r" });
    const { code } = await run("sf-timeline-log.ts", [slug, rec]);
    expect(code).toBe(0);
    const lines = readFileSync(join(projDir(slug), "timeline.jsonl"), "utf8").trim().split("\n");
    expect(JSON.parse(lines[lines.length - 1]!).event).toBe("gate-event");
  });
  test("unknown event type → non-zero exit + stderr mentions event", async () => {
    const rec = JSON.stringify({ ts: "x", event: "bogus" });
    const proc = Bun.spawn(["bun", join(import.meta.dir, "..", "bin", "sf-timeline-log.ts"), slug, rec], { stdout: "pipe", stderr: "pipe" });
    const err = await new Response(proc.stderr).text();
    const code = await proc.exited;
    expect(code).not.toBe(0);
    expect(err).toContain("event");
  });
});

describe("bin/sf-profile-log (SC-4)", () => {
  const slug = `test-sf-pf-${process.pid}`;
  afterAll(() => rmSync(projDir(slug), { recursive: true, force: true }));

  test("appends a profile record", async () => {
    const rec = JSON.stringify({ date: "2026-06-05", project_slug: slug, session_count: 1, topic: "t", design_doc: "d.md", type: "feature", challenged: true });
    const { code } = await run("sf-profile-log.ts", [slug, rec]);
    expect(code).toBe(0);
    expect(existsSync(join(projDir(slug), "profile.jsonl"))).toBe(true);
  });
});

describe("skills/learn/scripts (log+search)", () => {
  const slug = `test-sf-ln-${process.pid}`;
  afterAll(() => rmSync(projDir(slug), { recursive: true, force: true }));

  test("stats on empty store → total 0", async () => {
    const { code, out } = await run("skills/learn/scripts/search.ts", ["stats", slug]);
    expect(code).toBe(0);
    expect(JSON.parse(out).total).toBe(0);
  });
  test("search on empty store → []", async () => {
    const { code, out } = await run("skills/learn/scripts/search.ts", ["search", slug, "anything"]);
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual([]);
  });
  test("unknown subcommand → exit 1", async () => {
    expect((await run("skills/learn/scripts/search.ts", ["bogus", slug])).code).toBe(1);
  });
  test("log valid learning → appended, then stats total 1", async () => {
    const rec = JSON.stringify({ type: "pattern", key: "k-1", insight: "i", confidence: 8 });
    expect((await run("skills/learn/scripts/log.ts", [slug, rec])).code).toBe(0);
    const { out } = await run("skills/learn/scripts/search.ts", ["stats", slug]);
    expect(JSON.parse(out).total).toBe(1);
  });
  test("log illegal confidence → non-zero exit (schema-safe)", async () => {
    const bad = JSON.stringify({ type: "pattern", key: "k-2", insight: "i", confidence: 99 });
    expect((await run("skills/learn/scripts/log.ts", [slug, bad])).code).not.toBe(0);
  });
});
