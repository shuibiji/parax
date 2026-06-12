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

describe("bin/sf-artifact-name (需求号生成 + 建夹)", () => {
  const home = mkdtempSync(join(tmpdir(), "sf-an-home-"));
  const SLUG = "an-proj";
  afterAll(() => rmSync(home, { recursive: true, force: true }));
  /** 带 HOME 覆盖跑生成器(落盘进临时目录,不碰真实数据)。 */
  async function runAn(args: string[]): Promise<{ code: number; out: string }> {
    const proc = Bun.spawn(["bun", pathTo("sf-artifact-name.ts"), ...args], {
      stdout: "pipe", stderr: "pipe", env: { ...process.env, HOME: home },
    });
    const out = await new Response(proc.stdout).text();
    const code = await proc.exited;
    return { code, out: out.trim() };
  }

  test("生成需求号 {USER}-{TYPE}-{YYYYMMDD}-{HHMMSS} 并创建需求夹", async () => {
    const { code, out } = await runAn([SLUG, "REFACTOR", "w-jq", "20260620-143022"]);
    expect(code).toBe(0);
    expect(out).toBe("w_jq-REFACTOR-20260620-143022"); // USER 槽内部 `-` 消毒为 `_`
    expect(existsSync(join(home, ".strictest-father", "projects", SLUG, out))).toBe(true);
  });
  test("显式时间撞名 → 报错(非 -p:绝不静默合并进旧夹)", async () => {
    expect((await runAn([SLUG, "REFACTOR", "w-jq", "20260620-143022"])).code).not.toBe(0);
  });
  test("非法 TYPE → 非零退出", async () => {
    expect((await runAn([SLUG, "report", "wjq", "20260620-143022"])).code).not.toBe(0);
  });
  test("非法时间格式 → 非零退出(全局时间规约)", async () => {
    expect((await runAn([SLUG, "FEAT", "wjq", "20260605T120000"])).code).not.toBe(0);
  });
});

// (sf-phase-gate 的 CLI golden 已随台账化迁至 test/gate-json.test.ts,此处只留纯函数。)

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

describe("bin/sf-diff-scope (SC-2)", () => {
  test("bad base → empty file set → all-false scope", async () => {
    const { code, out } = await run("sf-diff-scope.ts", ["nonexistent-ref-xyz"]);
    expect(code).toBe(0);
    expect(JSON.parse(out).frontend).toBe(false);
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

describe("sf-learnings (log+search)", () => {
  const slug = `test-sf-ln-${process.pid}`;
  afterAll(() => rmSync(projDir(slug), { recursive: true, force: true }));

  test("stats on empty store → total 0", async () => {
    const { code, out } = await run("sf-learnings-search.ts", ["stats", slug]);
    expect(code).toBe(0);
    expect(JSON.parse(out).total).toBe(0);
  });
  test("search on empty store → []", async () => {
    const { code, out } = await run("sf-learnings-search.ts", ["search", slug, "anything"]);
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual([]);
  });
  test("unknown subcommand → exit 1", async () => {
    expect((await run("sf-learnings-search.ts", ["bogus", slug])).code).toBe(1);
  });
  test("log valid learning → appended, then stats total 1", async () => {
    const rec = JSON.stringify({ type: "pattern", key: "k-1", insight: "i", confidence: 8 });
    expect((await run("sf-learnings-log.ts", [slug, rec])).code).toBe(0);
    const { out } = await run("sf-learnings-search.ts", ["stats", slug]);
    expect(JSON.parse(out).total).toBe(1);
  });
  test("log illegal confidence → non-zero exit (schema-safe)", async () => {
    const bad = JSON.stringify({ type: "pattern", key: "k-2", insight: "i", confidence: 99 });
    expect((await run("sf-learnings-log.ts", [slug, bad])).code).not.toBe(0);
  });
});
