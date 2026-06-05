// bin.test.ts — P1 src/bin 命令层测试(SC-1/2/3/4/7/8)。
// 每个命令用 Bun.spawn 真起进程,断退出码 + stdout(对标场景 S2.2/S3.1-3/S4.1-2)。
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { verdictToExit } from "../src/bin/sf-gate.ts";

/** 某 slug 的运行期项目目录(与 paths.ts 同根),用于 P3 落盘断言 + 清理。 */
const projDir = (slug: string): string => join(homedir(), ".strictest-father", "projects", slug);

/** bin 命令绝对路径(import.meta.dir = test/,上溯到 src/bin/)。 */
const BIN = (f: string): string => join(import.meta.dir, "..", "src", "bin", f);

/** 起一个 bin 子进程,收集 stdout + 退出码。 */
async function run(file: string, args: string[]): Promise<{ code: number; out: string }> {
  const proc = Bun.spawn(["bun", BIN(file), ...args], { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(proc.stdout).text();
  const code = await proc.exited;
  return { code, out: out.trim() };
}

describe("src/bin/sf-gate verdictToExit (S3.3)", () => {
  test("PASS→0, FAIL→1", () => {
    expect(verdictToExit("PASS")).toBe(0);
    expect(verdictToExit("FAIL")).toBe(1);
  });
});

describe("src/bin/sf-slug (S4.1/S4.2)", () => {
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

describe("src/bin/sf-name (S2.2)", () => {
  test("design slots → type-last filename", async () => {
    const { code, out } = await run("sf-name.ts", ["design", "20260605T120000", "289103", "wjq", "feat"]);
    expect(code).toBe(0);
    expect(out).toBe("20260605T120000-289103-wjq-feat-design.md");
  });
  test("illegal type → non-zero exit", async () => {
    const { code } = await run("sf-name.ts", ["report", "20260605T120000", "289103", "wjq", "feat"]);
    expect(code).not.toBe(0);
  });
});

describe("src/bin/sf-gate (S3.1/S3.2)", () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-gate-"));
  const withScen = join(dir, "ok.md");
  const noScen = join(dir, "missing.md");
  writeFileSync(withScen, "## Approach Assessment\nx\n## Scenarios\ny\n");
  writeFileSync(noScen, "## Approach Assessment\nx\n");

  test("implement code=true with scenarios → exit 0", async () => {
    const { code } = await run("sf-gate.ts", ["implement", withScen, "--code"]);
    expect(code).toBe(0);
  });
  test("implement code=true without scenarios → exit 1", async () => {
    const { code } = await run("sf-gate.ts", ["implement", noScen, "--code"]);
    expect(code).toBe(1);
  });
});

// ── P2:确定性评审命令 ───────────────────────────────────────────────────
describe("src/bin/sf-detect (SC-2)", () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-detect-"));
  const codeDoc = join(dir, "code.md");
  const writeDoc = join(dir, "write.md");
  writeFileSync(codeDoc, "Build a TypeScript function and API endpoint with tests.\n");
  writeFileSync(writeDoc, "Write the blog post copy and documentation prose for readers.\n");
  test("code-bearing doc → code:true", async () => {
    const { code, out } = await run("sf-detect.ts", [codeDoc]);
    expect(code).toBe(0);
    expect(JSON.parse(out).code).toBe(true);
  });
  test("missing file → exit 2 (distinct from gate FAIL=1)", async () => {
    expect((await run("sf-detect.ts", ["/no/such/path.md"])).code).toBe(2);
  });
});

describe("src/bin/sf-scenario-validate (SC-2)", () => {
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

describe("src/bin/sf-premises (SC-2)", () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-prem-"));
  const withP = join(dir, "p.md");
  const noP = join(dir, "np.md");
  writeFileSync(withP, "## Premises\n- ✅ confirmed — a\n- ❌ rejected — b\n\n## Next\n");
  writeFileSync(noP, "## Problem\nx\n");
  test("doc with premises → exit 0 + counts", async () => {
    const { code, out } = await run("sf-premises.ts", [withP]);
    expect(code).toBe(0);
    expect(JSON.parse(out).total).toBeGreaterThan(0);
  });
  test("doc with zero premises → exit 1", async () => {
    expect((await run("sf-premises.ts", [noP])).code).toBe(1);
  });
});

describe("src/bin/sf-coverage (SC-2)", () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-cov-"));
  const doc = join(dir, "d.md");
  const scen = join(dir, "s.md");
  writeFileSync(doc, "## Success Criteria\n- **SC-1**: a\n- **SC-2**: b\n## Constraints\n");
  writeFileSync(scen, "### S1\n| Traces | SC-1 |\n|--|--|\nGiven x\nWhen y\nThen z\n");
  test("reports covered + uncovered", async () => {
    const { code, out } = await run("sf-coverage.ts", [doc, scen]);
    expect(code).toBe(0);
    const r = JSON.parse(out);
    expect(r.covered).toContain("SC-1");
    expect(r.uncovered).toContain("SC-2");
  });
});

describe("src/bin/sf-diff-scope (SC-2)", () => {
  test("bad base → empty file set → all-false scope", async () => {
    const { code, out } = await run("sf-diff-scope.ts", ["nonexistent-ref-xyz"]);
    expect(code).toBe(0);
    expect(JSON.parse(out).frontend).toBe(false);
  });
});

describe("src/bin/sf-tasks-aggregate (SC-2)", () => {
  test("no input files → empty array", async () => {
    const { code, out } = await run("sf-tasks-aggregate.ts", []);
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual([]);
  });
});

describe("src/bin/sf-routing (SC-12)", () => {
  test("prints namespaced routing block", async () => {
    const { code, out } = await run("sf-routing.ts", []);
    expect(code).toBe(0);
    expect(out).toContain("## Skill routing");
    expect(out).toContain("/strictest-father:plan");
    expect(out).toContain("/strictest-father:case-review");
  });
});

// ── P3:存储/查询命令 ────────────────────────────────────────────────────
describe("src/bin/sf-timeline-append (SC-8/S8.1/S8.2)", () => {
  const slug = `test-sf-tl-${process.pid}`;
  afterAll(() => rmSync(projDir(slug), { recursive: true, force: true }));

  test("valid gate-event → file gains a line, event=gate-event", async () => {
    const rec = JSON.stringify({ ts: "2026-06-05T00:00:00Z", event: "gate-event", branch: "b", decisions: "d", remaining: "r" });
    const { code } = await run("sf-timeline-append.ts", [slug, rec]);
    expect(code).toBe(0);
    const lines = readFileSync(join(projDir(slug), "timeline.jsonl"), "utf8").trim().split("\n");
    expect(JSON.parse(lines[lines.length - 1]!).event).toBe("gate-event");
  });
  test("unknown event type → non-zero exit + stderr mentions event", async () => {
    const rec = JSON.stringify({ ts: "x", event: "bogus" });
    const proc = Bun.spawn(["bun", join(import.meta.dir, "..", "src", "bin", "sf-timeline-append.ts"), slug, rec], { stdout: "pipe", stderr: "pipe" });
    const err = await new Response(proc.stderr).text();
    const code = await proc.exited;
    expect(code).not.toBe(0);
    expect(err).toContain("event");
  });
});

describe("src/bin/sf-profile-append (SC-4)", () => {
  const slug = `test-sf-pf-${process.pid}`;
  afterAll(() => rmSync(projDir(slug), { recursive: true, force: true }));

  test("appends a profile record", async () => {
    const rec = JSON.stringify({ date: "2026-06-05", project_slug: slug, session_count: 1, topic: "t", design_doc: "d.md", type: "new", challenged: true });
    const { code } = await run("sf-profile-append.ts", [slug, rec]);
    expect(code).toBe(0);
    expect(existsSync(join(projDir(slug), "profile.jsonl"))).toBe(true);
  });
});

describe("src/bin/sf-learn (SC-4)", () => {
  const slug = `test-sf-ln-${process.pid}`;
  afterAll(() => rmSync(projDir(slug), { recursive: true, force: true }));

  test("stats on empty store → total 0", async () => {
    const { code, out } = await run("sf-learn.ts", ["stats", slug]);
    expect(code).toBe(0);
    expect(JSON.parse(out).total).toBe(0);
  });
  test("search on empty store → []", async () => {
    const { code, out } = await run("sf-learn.ts", ["search", slug, "anything"]);
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual([]);
  });
  test("unknown subcommand → exit 1", async () => {
    expect((await run("sf-learn.ts", ["bogus", slug])).code).toBe(1);
  });
  test("log valid learning → appended, then stats total 1", async () => {
    const rec = JSON.stringify({ type: "pattern", key: "k-1", insight: "i", confidence: 8 });
    expect((await run("sf-learn.ts", ["log", slug, rec])).code).toBe(0);
    const { out } = await run("sf-learn.ts", ["stats", slug]);
    expect(JSON.parse(out).total).toBe(1);
  });
  test("log illegal confidence → non-zero exit (schema-safe)", async () => {
    const bad = JSON.stringify({ type: "pattern", key: "k-2", insight: "i", confidence: 99 });
    expect((await run("sf-learn.ts", ["log", slug, bad])).code).not.toBe(0);
  });
});
