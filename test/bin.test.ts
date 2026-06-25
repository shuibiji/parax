/**
 * @fileoverview bin 命令层测试。
 * 每个命令用 Bun.spawn 真起进程,断退出码 + stdout。
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeDiff } from "../bin/diff-scope.ts";

/** 某 slug 的运行期项目目录(与 paths.ts 同根),用于落盘断言 + 清理。 */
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

describe("bin/slug", () => {
  test("git URL → owner-repo", async () => {
    const { code, out } = await run("slug.ts", ["git@github.com:owner/repo.git"]);
    expect(code).toBe(0);
    expect(out).toBe("owner-repo");
  });
  test("empty → unknown", async () => {
    const { out } = await run("slug.ts", [""]);
    expect(out).toBe("unknown");
  });
});

describe("plan init (需求号生成 + 建夹)", () => {
  const home = mkdtempSync(join(tmpdir(), "sf-an-home-"));
  const SLUG = "an-proj";
  afterAll(() => rmSync(home, { recursive: true, force: true }));
  /** 带 HOME 覆盖跑生成器(落盘进临时目录,不碰真实数据)。 */
  async function runAn(args: string[]): Promise<{ code: number; out: string }> {
    const proc = Bun.spawn(["bun", pathTo("plan.ts"), "init", ...args], {
      stdout: "pipe", stderr: "pipe", env: { ...process.env, HOME: home },
    });
    const out = await new Response(proc.stdout).text();
    const code = await proc.exited;
    return { code, out: out.trim() };
  }

  test("生成计划号 {USER}-{BRANCH}-{YYYYMMDD}-{HHMMSS} 并创建计划夹", async () => {
    const { code, out } = await runAn([SLUG, "test-br", "w-jq", "20260620-143022"]);
    expect(code).toBe(0);
    expect(out).toBe("w_jq-test-br-20260620-143022");
    expect(existsSync(join(home, ".strictest-father", "projects", SLUG, out))).toBe(true);
  });
  test("显式时间撞名 → 报错(非 -p:绝不静默合并进旧夹)", async () => {
    expect((await runAn([SLUG, "test-br", "w-jq", "20260620-143022"])).code).not.toBe(0);
  });

  test("非法时间格式 → 非零退出(全局时间规约)", async () => {
    expect((await runAn([SLUG, "test-br", "wjq", "20260605T120000"])).code).not.toBe(0);
  });
});

describe("plan questions (按 type 分三套主线)", () => {
  test("feature → 决策链问题集", async () => {
    const { code, out } = await run("plan.ts", ["questions", "feature"]);
    expect(code).toBe(0);
    expect(out).toContain("Feature — Diagnostic Questions");
    expect(out).toContain("Should this be built at all?");
    expect(out).toContain("why is it better?");
  });

  test("fix → 根因诊断问题集", async () => {
    const { code, out } = await run("plan.ts", ["questions", "fix"]);
    expect(code).toBe(0);
    expect(out).toContain("Fix — Diagnostic Questions");
    expect(out).toContain("Is the bug real");
    expect(out).toContain("root cause");
  });

  test("refactor → 重构纪律问题集(测试保护是前提)", async () => {
    const { code, out } = await run("plan.ts", ["questions", "refactor"]);
    expect(code).toBe(0);
    expect(out).toContain("Refactor — Diagnostic Questions");
    expect(out).toContain("test coverage to protect it");
  });

  test("缺/非法 type → 非零退出", async () => {
    expect((await run("plan.ts", ["questions"])).code).not.toBe(0);
    expect((await run("plan.ts", ["questions", "bogus"])).code).not.toBe(0);
  });
});

describe("diff-scope (扫改动域)", () => {
  test("对本项目跑 → 退出0,返回 stacks/scopes/diffLines/testFrameworks", async () => {
    const { code, out } = await run("diff-scope.ts", ["origin/main", "."]);
    expect(code).toBe(0);
    const r = JSON.parse(out);
    expect(r).toHaveProperty("stacks");
    expect(r).toHaveProperty("scopes");
    expect(r).toHaveProperty("diffLines");
    expect(r).toHaveProperty("testFrameworks");
    expect(Array.isArray(r.stacks)).toBe(true);
    expect(Array.isArray(r.scopes)).toBe(true);
    expect(typeof r.diffLines).toBe("number");
  });

  test("frontend 文件不遮蔽同一 diff 里的 backend 文件", () => {
    const r = analyzeDiff(["src/view.tsx", "bin/task.ts"], ["package.json"], [], 12);
    expect(r.scopes).toContain("frontend");
    expect(r.scopes).toContain("backend");
  });

  test("docs-only diff 在有技术栈项目里仍只标 docs", () => {
    const r = analyzeDiff(["README.md"], ["package.json"], [], 2);
    expect(r.stacks).toContain("node");
    expect(r.scopes).toEqual(["docs"]);
  });

  test("base 不存在 → baseResolved:false(消费方据此 fail-safe,不把假性0当小diff)", async () => {
    const { code, out } = await run("diff-scope.ts", ["origin/does-not-exist-xyz", "."]);
    expect(code).toBe(0);
    const r = JSON.parse(out);
    expect(r.baseResolved).toBe(false);
    expect(r.diffLines).toBe(0); // 算不出 → 0,但 baseResolved 揭示这是假象
  });

  test("base 存在(HEAD)→ baseResolved:true", async () => {
    const r = JSON.parse((await run("diff-scope.ts", ["HEAD", "."])).out);
    expect(r.baseResolved).toBe(true);
  });

  test("base 是合法 commit 但与 HEAD 无共同祖先 → baseResolved:false(merge-base 失败)", async () => {
    const repo = mkdtempSync(join(tmpdir(), "sf-ds-orphan-"));
    const git = (args: string[]) => Bun.spawnSync(["git", ...args], { cwd: repo, stdout: "pipe", stderr: "ignore" });
    git(["init"]); git(["config", "user.email", "t@t"]); git(["config", "user.name", "t"]);
    writeFileSync(join(repo, "a.txt"), "a");
    git(["add", "a.txt"]); git(["commit", "-m", "a"]);
    const shaA = new TextDecoder().decode(git(["rev-parse", "HEAD"]).stdout).trim();
    git(["checkout", "--orphan", "orphan"]);
    writeFileSync(join(repo, "b.txt"), "b");
    git(["add", "b.txt"]); git(["commit", "-m", "b"]);
    // HEAD 现在在 orphan(与 shaA 无共同祖先);shaA 是合法 commit,但 merge-base(shaA,HEAD) 失败。
    const proc = Bun.spawn(["bun", pathTo("diff-scope.ts"), shaA, "."], { cwd: repo, stdout: "pipe", stderr: "ignore" });
    const out = await new Response(proc.stdout).text();
    await proc.exited;
    rmSync(repo, { recursive: true, force: true });
    expect(JSON.parse(out).baseResolved).toBe(false);
  });

  test("--plan 只算本计划的 tag 提交,不含同分支别的计划(多计划隔离)", async () => {
    const repo = mkdtempSync(join(tmpdir(), "sf-ds-plan-"));
    const g = (a: string[]) => Bun.spawnSync(["git", ...a], { cwd: repo, stdout: "ignore", stderr: "ignore" });
    g(["init"]); g(["config", "user.email", "t@t"]); g(["config", "user.name", "t"]);
    mkdirSync(join(repo, "src")); mkdirSync(join(repo, "db"));
    writeFileSync(join(repo, "README.md"), "init"); g(["add", "-A"]); g(["commit", "-m", "init"]);
    writeFileSync(join(repo, "src/auth.ts"), "auth"); g(["add", "-A"]); g(["commit", "-m", "[wjq-aaa-20260101-000000] auth"]);
    writeFileSync(join(repo, "db/001.sql"), "mig"); g(["add", "-A"]); g(["commit", "-m", "[wjq-aaa-20260101-000000] mig"]);
    writeFileSync(join(repo, "src/view.tsx"), "view"); g(["add", "-A"]); g(["commit", "-m", "[wjq-bbb-20260202-000000] view"]);
    const scopeOf = async (planId: string) => {
      const proc = Bun.spawn(["bun", pathTo("diff-scope.ts"), "--plan", planId, "."], { cwd: repo, stdout: "pipe", stderr: "ignore" });
      const out = await new Response(proc.stdout).text(); await proc.exited;
      return JSON.parse(out).scopes as string[];
    };
    const a = await scopeOf("wjq-aaa-20260101-000000");
    const b = await scopeOf("wjq-bbb-20260202-000000");
    rmSync(repo, { recursive: true, force: true });
    expect(a).toContain("db");            // A 碰了 db
    expect(a).not.toContain("frontend");  // A 没碰 frontend(那是 B 的)
    expect(b).toContain("frontend");      // B 碰了 frontend
    expect(b).not.toContain("db");        // B 没碰 db(那是 A 的)
  });

  test("--plan 非合法 plan-id(元字符 / 普通词 / flag)→ 拒", async () => {
    expect((await run("diff-scope.ts", ["--plan", "a;touch /tmp/sf-x"])).code).not.toBe(0); // 元字符
    expect((await run("diff-scope.ts", ["--plan", "aaa"])).code).not.toBe(0);                // 非 plan-id 格式
    expect((await run("diff-scope.ts", ["--plan", "wjq-x-20260101-000000"])).code).toBe(0);  // 合法
  });
});

describe("select-checklists --from-files (写时按计划文件选清单,不走 git diff)", () => {
  // 断言落在 security/data-migration:二者是 NEVER_GATE 保险清单,scope 命中即 LOAD,
  // 不受 journal 命中率门控影响 → 与 slug 是否有历史无关,确定性成立。
  test("计划文件含 auth+db → LOAD security + data-migration", async () => {
    const { code, out } = await run("select-checklists.ts", [
      "sf-fromfiles-probe", "--from-files", "src/auth/login.ts", "db/migrate/001_init.sql",
    ]);
    expect(code).toBe(0);
    const loadLine = out.split("\n").find((l) => l.startsWith("LOAD:")) ?? "";
    expect(loadLine).toContain("security");
    expect(loadLine).toContain("data-migration");
  });

  test("--from-files 后无文件 → 非零退出(用法错)", async () => {
    expect((await run("select-checklists.ts", ["sf-fromfiles-probe", "--from-files"])).code).not.toBe(0);
  });

  test("--from-files 不吞下一个模式开关的值(--from-files --plan x → from-files 空,报错)", async () => {
    // --from-files 后紧跟 --plan,文件列表应为空(不把 plan-id 当文件),触发 needs-file。
    expect((await run("select-checklists.ts", ["slug", "--from-files", "--plan", "wjq-x-20260101-000000"])).code).not.toBe(0);
  });

  test("--plan 非合法 plan-id → 干净 CLI 错误(非未捕获异常)", async () => {
    const { code, out } = await run("select-checklists.ts", ["slug", "--plan", "aaa"]);
    expect(code).not.toBe(0);
    expect(out).not.toContain("error:"); // 不是 bun 抛栈;stderr 才是友好消息,stdout 干净
  });
});

describe("select-checklists --from-files 写时不受 review 命中率门控", () => {
  // 门控是审时省 token 机制;写时是预防,scope 命中的领域标准都该加载。
  // 用临时 HOME 造 performance 达 GATE_CANDIDATE(10 派发 0 发现),验证写时仍 LOAD。
  const home = mkdtempSync(join(tmpdir(), "sf-cl-home-"));
  const SLUG = "gate-proj";
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  test("performance 历史 10 次 0 发现(GATE_CANDIDATE)→ 写时碰 backend 仍 LOAD", async () => {
    const dir = join(home, ".strictest-father", "projects", SLUG);
    mkdirSync(dir, { recursive: true });
    const recs = Array.from({ length: 10 }, () =>
      JSON.stringify({ checklists: { performance: { dispatched: true, findings: 0 } } }),
    ).join("\n");
    writeFileSync(join(dir, "main-journal.jsonl"), `${recs}\n`);

    const proc = Bun.spawn(
      ["bun", pathTo("select-checklists.ts"), SLUG, "--from-files", "src/server/handler.ts"],
      { stdout: "pipe", stderr: "pipe", env: { ...process.env, HOME: home } },
    );
    const out = (await new Response(proc.stdout).text()).trim();
    await proc.exited;
    const loadLine = out.split("\n").find((l) => l.startsWith("LOAD:")) ?? "";
    expect(loadLine).toContain("performance");
  });
});

describe("checklist-stats stats 读 plan-dir 子夹的 journal(非顶层平铺)", () => {
  // 命中率自学习的输入是 <projectDir>/<plan-id>/journal.jsonl;stats 须下探计划夹读取,
  // 而非在项目夹顶层平铺扫描。本测试锁住这条读取路径。
  const home = mkdtempSync(join(tmpdir(), "sf-cs-home-"));
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  async function spawnHome(file: string, args: string[]): Promise<{ code: number; out: string }> {
    const proc = Bun.spawn(["bun", pathTo(file), ...args], {
      stdout: "pipe", stderr: "pipe", env: { ...process.env, HOME: home },
    });
    const out = await new Response(proc.stdout).text();
    const code = await proc.exited;
    return { code, out: out.trim() };
  }

  /** 每条用例独立 slug,自建全部前置,互不依赖(可单独 -t 跑)。 */
  const planDirOf = (slug: string, planId: string) =>
    join(home, ".strictest-father", "projects", slug, planId);

  test("journal 写入两个计划夹后 stats 跨计划聚合命中率", async () => {
    const slug = "cs-agg";
    const p1 = planDirOf(slug, "wjq-a-20260101-000000");
    const p2 = planDirOf(slug, "wjq-b-20260202-000000");
    mkdirSync(p1, { recursive: true });
    mkdirSync(p2, { recursive: true });
    await spawnHome("journal.ts", ["log", p1, JSON.stringify({ type: "review", status: "clean", checklists: { testing: { dispatched: true, findings: 2 } } })]);
    await spawnHome("journal.ts", ["log", p2, JSON.stringify({ type: "review", status: "clean", checklists: { testing: { dispatched: true, findings: 1 } } })]);
    const { code, out } = await spawnHome("checklist-stats.ts", ["stats", slug]);
    expect(code).toBe(0);
    const line = out.split("\n").find((l) => l.startsWith("testing:")) ?? "";
    expect(line).toContain("dispatches=2");
    expect(line).toContain("findings=3");
  });

  test("非计划夹(非 plan-id)的 journal.jsonl 不算进命中率", async () => {
    const slug = "cs-stray";
    const good = planDirOf(slug, "wjq-a-20260101-000000");
    const stray = planDirOf(slug, "archive"); // 非 plan-id 夹名
    mkdirSync(good, { recursive: true });
    mkdirSync(stray, { recursive: true });
    await spawnHome("journal.ts", ["log", good, JSON.stringify({ type: "review", status: "clean", checklists: { testing: { dispatched: true, findings: 3 } } })]);
    writeFileSync(join(stray, "journal.jsonl"),
      `${JSON.stringify({ type: "review", status: "clean", checklists: { testing: { dispatched: true, findings: 9 } } })}\n`);
    const { out } = await spawnHome("checklist-stats.ts", ["stats", slug]);
    const line = out.split("\n").find((l) => l.startsWith("testing:")) ?? "";
    // 只算合法夹那一条:dispatches=1 findings=3。杂目录若被算入会变 2/12。
    expect(line).toContain("dispatches=1");
    expect(line).toContain("findings=3");
  });
});

describe("bin/sf-scenarios-validate", () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-scv-"));
  const ok = join(dir, "ok.md");
  const bad = join(dir, "bad.md");
  const body = `# Scenarios — wjq-feature-login-20260613-101500\n### S1: t\nGiven a\nWhen b\nThen c\n`;
  writeFileSync(ok, body);
  writeFileSync(bad, body.replace("When b\n", ""));
  test("valid scenarios → exit 0", async () => {
    expect((await run("scenarios.ts", ["validate", ok])).code).toBe(0);
  });
  test("missing When → exit 1", async () => {
    expect((await run("scenarios.ts", ["validate", bad])).code).toBe(1);
  });
});

describe("learnings (log+search)", () => {
  const slug = `test-sf-ln-${process.pid}`;
  afterAll(() => rmSync(projDir(slug), { recursive: true, force: true }));

  test("stats on empty store → total 0", async () => {
    const { code, out } = await run("learnings.ts", ["stats", slug]);
    expect(code).toBe(0);
    expect(JSON.parse(out).total).toBe(0);
  });
  test("search on empty store → []", async () => {
    const { code, out } = await run("learnings.ts", ["search", slug, "anything"]);
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual([]);
  });
  test("unknown subcommand → exit 1", async () => {
    expect((await run("learnings.ts", ["bogus", slug])).code).toBe(1);
  });
  test("log valid learning → appended, then stats total 1", async () => {
    const rec = JSON.stringify({ type: "pattern", key: "k-1", insight: "i", confidence: 8 });
    expect((await run("learnings.ts", ["log", slug, rec])).code).toBe(0);
    const { out } = await run("learnings.ts", ["stats", slug]);
    expect(JSON.parse(out).total).toBe(1);
  });
  test("log illegal confidence → non-zero exit (schema-safe)", async () => {
    const bad = JSON.stringify({ type: "pattern", key: "k-2", insight: "i", confidence: 99 });
    expect((await run("learnings.ts", ["log", slug, bad])).code).not.toBe(0);
  });
});

describe("journal log→status 往返(~ 路径必经 fs.ts 展开)", () => {
  const home = mkdtempSync(join(tmpdir(), "sf-rv-home-"));
  const SLUG = "rv-proj";
  const PLAN_ID = "wjq-feat-login-20260620-160000";
  const planDirAbs = join(home, ".strictest-father", "projects", SLUG, PLAN_ID);
  mkdirSync(planDirAbs, { recursive: true });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  /** 带 HOME 覆盖跑 reviews(落盘进临时 home,~ 由 fs.ts 展开到此)。 */
  async function runRv(args: string[]): Promise<{ code: number; out: string }> {
    const proc = Bun.spawn(["bun", pathTo("journal.ts"), ...args], {
      stdout: "pipe", stderr: "pipe", env: { ...process.env, HOME: home },
    });
    const out = await new Response(proc.stdout).text();
    const code = await proc.exited;
    return { code, out: out.trim() };
  }

  test("log 写入后 status 必须读回同一条(绝对 plan-dir)", async () => {
    const rec = JSON.stringify({ type: "plan-review", status: "clean", issues_found: 0, via: "autoplan" });
    expect((await runRv(["log", planDirAbs, rec])).code).toBe(0);
    const { code, out } = await runRv(["status", planDirAbs]);
    expect(code).toBe(0);
    const state = JSON.parse(out);
    expect(state.reviewed).toBe(true);
    expect(state.reviewState).toBe("clean");
    expect(state.decisions).toHaveLength(1);
    expect(state.decisions[0]).toMatchObject({ type: "plan-review", status: "clean" });
  });

  test("status 接受 ~ 形式 plan-dir(经 expandTilde 命中临时 home)", async () => {
    const tildeDir = `~/.strictest-father/projects/${SLUG}/${PLAN_ID}`;
    const { code, out } = await runRv(["status", tildeDir]);
    expect(code).toBe(0);
    expect(JSON.parse(out).reviewed).toBe(true);
  });

  test("一道评审 clean + 另一道 issues_found → reviewed=false(任一未决就不算审过,不放水给下游)", async () => {
    const mixDir = join(home, ".strictest-father", "projects", SLUG, "wjq-feat-mix-20260620-170000");
    mkdirSync(mixDir, { recursive: true });
    await runRv(["log", mixDir, JSON.stringify({ type: "plan-review", status: "clean", via: "standalone" })]);
    await runRv(["log", mixDir, JSON.stringify({ type: "eng-review", status: "issues_found", via: "standalone", substance_hash: "0123456789abcdef" })]);
    const { out } = await runRv(["status", mixDir]);
    const state = JSON.parse(out);
    expect(state.reviewed).toBe(false);
    expect(state.reviewState).toBe("issues");
    expect(state.decisions).toHaveLength(2);
  });

  test("只有 plan 记录、无任何评审 → reviewState=none(区别于'审了有未决')", async () => {
    const noneDir = join(home, ".strictest-father", "projects", SLUG, "wjq-feat-none-20260620-180000");
    mkdirSync(noneDir, { recursive: true });
    await runRv(["log", noneDir, JSON.stringify({ type: "plan", status: "clean", plan_type: "feature" })]);
    const { out } = await runRv(["status", noneDir]);
    const state = JSON.parse(out);
    expect(state.reviewed).toBe(false);
    expect(state.reviewState).toBe("none");
  });

  test("只有 plan-review clean 但无 eng-review → hasCleanEngReview=false(防假门)", async () => {
    const d = join(home, ".strictest-father", "projects", SLUG, "wjq-pronly-20260624-100000");
    mkdirSync(d, { recursive: true });
    await runRv(["log", d, JSON.stringify({ type: "plan-review", status: "clean", via: "autoplan" })]);
    const { out } = await runRv(["status", d]);
    const state = JSON.parse(out);
    expect(state.reviewed).toBe(true);               // reviewState 全局聚合:有评审且全 clean
    expect(state.reviewState).toBe("clean");
    expect(state.hasCleanEngReview).toBe(false);      // 但 eng-review 根本没跑
  });

  test("eng-review clean → hasCleanEngReview=true", async () => {
    const d = join(home, ".strictest-father", "projects", SLUG, "wjq-engok-20260624-100001");
    mkdirSync(d, { recursive: true });
    await runRv(["log", d, JSON.stringify({ type: "plan-review", status: "clean", via: "autoplan" })]);
    await runRv(["log", d, JSON.stringify({ type: "eng-review", status: "clean", via: "autoplan", substance_hash: "0123456789abcdef" })]);
    const { out } = await runRv(["status", d]);
    const state = JSON.parse(out);
    expect(state.hasCleanEngReview).toBe(true);
    expect(state.engReviewSubstanceHash).toBe("0123456789abcdef");
  });

  test("eng-review 缺 substance_hash / 非法 hash → 写侧拒(陈旧检测依据不得缺失)", async () => {
    const d = join(home, ".strictest-father", "projects", SLUG, "wjq-nohash-20260624-100008");
    mkdirSync(d, { recursive: true });
    // 缺 substance_hash
    expect((await runRv(["log", d, JSON.stringify({ type: "eng-review", status: "clean" })])).code).not.toBe(0);
    // 非法 hash(非 16 hex)
    expect((await runRv(["log", d, JSON.stringify({ type: "eng-review", status: "clean", substance_hash: "xyz" })])).code).not.toBe(0);
    // 合法 → 放行
    expect((await runRv(["log", d, JSON.stringify({ type: "eng-review", status: "clean", substance_hash: "abcdef0123456789" })])).code).toBe(0);
    // plan-review 不强制 substance_hash(只 eng-review 是 implement 陈旧依据)
    expect((await runRv(["log", d, JSON.stringify({ type: "plan-review", status: "clean" })])).code).toBe(0);
  });

  test("clean 与未决计数矛盾 → 拒写且不落盘(含数字字符串绕过/object绕过)", async () => {
    const d = join(home, ".strictest-father", "projects", SLUG, "wjq-contradict-20260624-100002");
    mkdirSync(d, { recursive: true });
    for (const bad of [
      { type: "review", status: "clean", critical: 1 },
      { type: "review", status: "clean", unresolved: 2 },
      { type: "plan-review", status: "clean", critical_gaps: 1 },
      { type: "review", status: "clean", critical: "1" }, // 字符串数字不得绕过
      { type: "review", status: "clean", critical: {} as unknown }, // object 不得绕过
      { type: "review", status: "clean", unresolved: [] as unknown }, // array 不得绕过
      { type: "review", status: "clean", critical_gaps: "abc" }, // 不可解析字符串
    ]) {
      expect((await runRv(["log", d, JSON.stringify(bad)])).code).not.toBe(0);
    }
    // 全被拒 → journal 仍空 → status 读到 0 条
    const state = JSON.parse((await runRv(["status", d])).out);
    expect(state.decisions).toHaveLength(0);
  });

  test("合法 clean:issues_found(含已修)/informational(非阻塞备注)/裸记录都放行(防误伤)", async () => {
    const d = join(home, ".strictest-father", "projects", SLUG, "wjq-cleanok-20260624-100003");
    mkdirSync(d, { recursive: true });
    expect((await runRv(["log", d, JSON.stringify({ type: "review", status: "clean", issues_found: 5, critical: 0 })])).code).toBe(0);
    expect((await runRv(["log", d, JSON.stringify({ type: "review", status: "clean", informational: 3 })])).code).toBe(0);
    // issues_found 状态本就该带未决计数,不受一致性闸影响
    expect((await runRv(["log", d, JSON.stringify({ type: "review", status: "issues_found", critical: 3 })])).code).toBe(0);
  });

  test("已落盘的矛盾 clean 行(绕过写侧)→ 读侧不当通过", async () => {
    const d = join(home, ".strictest-father", "projects", SLUG, "wjq-ondisk-20260624-100004");
    mkdirSync(d, { recursive: true });
    // 直接写文件,绕过 logDecision 写侧闸,模拟历史坏数据/手工编辑
    writeFileSync(join(d, "journal.jsonl"),
      `${JSON.stringify({ plan_id: "wjq-ondisk-20260624-100004", type: "eng-review", status: "clean", critical: 2, ts: "2026-01-01T00:00:00.000Z" })}\n`);
    const state = JSON.parse((await runRv(["status", d])).out);
    expect(state.reviewState).toBe("issues");      // 矛盾 clean 不算审干净
    expect(state.hasCleanEngReview).toBe(false);    // 也不放行 implement 开工闸
  });

  test("malformedLines:坏行(语法坏 + 缺信封)被计数,门控据此判台账不可信", async () => {
    const d = join(home, ".strictest-father", "projects", SLUG, "wjq-malformed-20260624-100007");
    mkdirSync(d, { recursive: true });
    // 合法 clean eng-review
    await runRv(["log", d, JSON.stringify({ type: "eng-review", status: "clean", substance_hash: "0123456789abcdef" })]);
    expect(JSON.parse((await runRv(["status", d])).out).malformedLines).toBe(0);
    // 直接追加:一条 JSON 语法坏(缺闭合括号)+ 一条 JSON 合法但缺信封字段(无 ts)
    const f = join(d, "journal.jsonl");
    writeFileSync(f, `${readFileSync(f, "utf8")}{"type":"eng-review","status":"issues_found"\n{"type":"review","status":"clean"}\n`);
    const state = JSON.parse((await runRv(["status", d])).out);
    expect(state.malformedLines).toBe(2);            // 两类坏行都计入
    // 坏行被吞后旧 clean 仍在 → hasCleanEngReview 仍 true,正因如此才需 malformedLines 兜底门控
    expect(state.hasCleanEngReview).toBe(true);
  });

  test("latestCodeReviewClean:正常 review clean → true;矛盾 review clean → false(闭环判据)", async () => {
    const ok = join(home, ".strictest-father", "projects", SLUG, "wjq-revok-20260624-100005");
    const bad = join(home, ".strictest-father", "projects", SLUG, "wjq-revbad-20260624-100006");
    mkdirSync(ok, { recursive: true });
    mkdirSync(bad, { recursive: true });
    await runRv(["log", ok, JSON.stringify({ type: "review", status: "clean", issues_found: 0 })]);
    expect(JSON.parse((await runRv(["status", ok])).out).latestCodeReviewClean).toBe(true);
    // 矛盾 review 行直接写盘(绕过写侧),闭环判据须判 false
    writeFileSync(join(bad, "journal.jsonl"),
      `${JSON.stringify({ plan_id: "wjq-revbad-20260624-100006", type: "review", status: "clean", critical: 1, ts: "2026-01-01T00:00:00.000Z" })}\n`);
    expect(JSON.parse((await runRv(["status", bad])).out).latestCodeReviewClean).toBe(false);
  });
});

describe("scenarios CLI 接受 ~ 形式路径(经 fs.ts 展开)", () => {
  const home = mkdtempSync(join(tmpdir(), "sf-sc-home-"));
  const sub = join(home, "wk");
  mkdirSync(sub, { recursive: true });
  const scBody = `# Scenarios — wjq-feature-login-20260613-101500\n### S1: t\nGiven a\nWhen b\nThen c\n`;
  writeFileSync(join(sub, "scenarios.md"), scBody);
  writeFileSync(join(sub, "plan.md"), "## Premises\nnone\n## Constraints\nnone\n");
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  /** 带 HOME 覆盖跑 scenarios(~ 由 fs.ts 展开到临时 home)。 */
  async function runSc(args: string[]): Promise<number> {
    const proc = Bun.spawn(["bun", pathTo("scenarios.ts"), ...args], {
      stdout: "pipe", stderr: "pipe", env: { ...process.env, HOME: home },
    });
    return proc.exited;
  }

  test("validate ~/…scenarios.md → exit 0(readFileOrExit 展开,不再读不了)", async () => {
    expect(await runSc(["validate", "~/wk/scenarios.md"])).toBe(0);
  });
  test("coverage ~/…plan.md ~/…scenarios.md → exit 0(不再假性 file-not-found)", async () => {
    expect(await runSc(["coverage", "~/wk/plan.md", "~/wk/scenarios.md"])).toBe(0);
  });

  test("coverage 只数 ## Premises / ## Constraints 段,REVIEW REPORT 的 confirmed 行和别段列表不虚高", async () => {
    const planWithReport = [
      "## Premises",
      "- P1 (confirmed): a",
      "- P2 (confirmed): b",
      "## Constraints",
      "- c1",
      "- c2",
      "- c3",
      "## REVIEW REPORT",
      "### Premise Gate",
      "- confirmed 2 · revised 0 · rejected 0",
      "### NOT in scope",
      "- x",
      "- y",
      "",
    ].join("\n");
    writeFileSync(join(sub, "plan-report.md"), planWithReport);
    const proc = Bun.spawn(["bun", pathTo("scenarios.ts"), "coverage", "~/wk/plan-report.md", "~/wk/scenarios.md"], {
      stdout: "pipe", stderr: "pipe", env: { ...process.env, HOME: home },
    });
    const out = await new Response(proc.stdout).text();
    await proc.exited;
    const cov = JSON.parse(out);
    // 旧实现扫全文会数成 confirmed 3 / constraints 6;限定段后回到真值 2 / 3。
    expect(cov.premises.confirmed).toBe(2);
    expect(cov.constraints).toBe(3);
  });
});

describe("tasks emit→aggregate 往返(计划级任务清单)", () => {
  const home = mkdtempSync(join(tmpdir(), "sf-tsk-home-"));
  const SLUG = "tsk-proj";
  const PLAN = "wjq-feat-tasks-20260623-000000";
  const planDirAbs = join(home, ".strictest-father", "projects", SLUG, PLAN);
  mkdirSync(planDirAbs, { recursive: true });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  async function runTsk(args: string[]): Promise<{ code: number; out: string }> {
    const proc = Bun.spawn(["bun", pathTo("tasks.ts"), ...args], {
      stdout: "pipe", stderr: "pipe", env: { ...process.env, HOME: home },
    });
    const out = await new Response(proc.stdout).text();
    const code = await proc.exited;
    return { code, out: out.trim() };
  }

  test("emit 一条 eng-review 任务 → aggregate 能读到", async () => {
    const rec = JSON.stringify({
      id: "T1", priority: "P1", component: "server", files: ["src/server.ts"],
      effort_human: "1h", effort_cc: "10min", title: "Add DELETE route",
      source_finding: "④ Impact", verify: "bun test",
    });
    const { code } = await runTsk(["emit", planDirAbs, "eng-review", rec]);
    expect(code).toBe(0);
    const { out } = await runTsk(["aggregate", planDirAbs]);
    expect(out).toContain("Add DELETE route");
    expect(out).toContain("eng-review");
  });

  test("聚合去重:同 component+files+title 只留一条", async () => {
    const dedupDir = join(home, ".strictest-father", "projects", SLUG, "wjq-dedup-20260623-000001");
    mkdirSync(dedupDir, { recursive: true });
    const t1 = JSON.stringify({
      id: "T1", priority: "P1", component: "lib", files: ["lib/x.ts"],
      effort_human: "2h", effort_cc: "15min", title: "Refactor X",
      source_finding: "f1", verify: "test",
    });
    const t2 = JSON.stringify({
      id: "T1-dup", priority: "P1", component: "lib", files: ["lib/x.ts"],
      effort_human: "1h", effort_cc: "5min", title: "Refactor X",
      source_finding: "dup", verify: "test",
    });
    await runTsk(["emit", dedupDir, "eng-review", t1]);
    await runTsk(["emit", dedupDir, "plan-review", t2]);
    const { out } = await runTsk(["aggregate", dedupDir]);
    const lines = (out.match(/^- \[ \]/gm) ?? []).length;
    expect(lines).toBe(1);
  });

  test("非法 phase → exit 1", async () => {
    const { code } = await runTsk(["emit", planDirAbs, "bogus", '{"id":"T1"}']);
    expect(code).toBe(1);
  });

  test("空目录 → toutch 空结果(不崩)", async () => {
    const emptyDir = join(home, ".strictest-father", "projects", SLUG, "wjq-empty-20260623-000001");
    mkdirSync(emptyDir, { recursive: true });
    const { code, out } = await runTsk(["aggregate", emptyDir]);
    expect(code).toBe(0);
    expect(out).toContain("No tasks");
  });
});
