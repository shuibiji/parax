// gate-json.test.ts — sf-phase-gate(需求夹台账驱动)的纯逻辑 + CLI golden(三态 × 带/不带 --json)。
// CLI 用例通过覆盖 HOME 指向临时需求夹,不碰真实数据。
import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verdictToExit, resolveGate, buildContext, type GateEnv } from "../bin/sf-phase-gate.ts";
import type { Task } from "../lib/tasks.ts";

const BIN = join(import.meta.dir, "..", "bin", "sf-phase-gate.ts");
const SLUG = "gate-json-proj";
const REQ = "wjq-REFACTOR-20260620-143022";

const row = (over: Partial<Task> = {}): Task => ({
  id: "T001", task_name: "x", task_type: "refactor", track: "code",
  group: "g1", branch: null, dt: "20260620-143500", updated: "20260620-143500",
  deps: [], files: ["a.ts"], verify: ["bun test"], why: "w", status: "scenarios", note: null,
  ...over,
});

/** 测试用门禁环境(全可注入)。 */
const envOf = (over: Partial<GateEnv> = {}): GateEnv => ({
  autoplanVerdict: "PASS",
  scenarioExists: () => true,
  ...over,
});

/** 建临时 HOME + 需求夹(台账 + 可选 autoplan/场景文件),返回 HOME。 */
function tmpHome(rows: Task[], opts: { autoplan?: string; scenarios?: string[] } = {}): string {
  const home = mkdtempSync(join(tmpdir(), "sf-gate-home-"));
  const reqDir = join(home, ".strictest-father", "projects", SLUG, REQ);
  mkdirSync(join(reqDir, "scenarios"), { recursive: true });
  writeFileSync(join(reqDir, "tasks.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
  if (opts.autoplan !== undefined) { writeFileSync(join(reqDir, "autoplan.md"), opts.autoplan, "utf8"); }
  for (const s of opts.scenarios ?? []) { writeFileSync(join(reqDir, "scenarios", s), "# x\n", "utf8"); }
  return home;
}

async function run(home: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  const proc = Bun.spawn(["bun", BIN, ...args], {
    stdout: "pipe", stderr: "pipe",
    env: { ...process.env, HOME: home },
  });
  const out = await new Response(proc.stdout).text();
  const err = await new Response(proc.stderr).text();
  const code = await proc.exited;
  return { code, out: out.trim(), err: err.trim() };
}

// ── 纯函数:resolveGate(判决唯一入口,fs 注入) ──
describe("resolveGate", () => {
  test("implement(code):scenarios 档 + 场景文件在场 → PASS", () => {
    const r = resolveGate([row()], "implement", "T001", false, envOf());
    expect(r.result.verdict).toBe("PASS");
    expect(r.reason).toBeNull();
  });
  test("implement(code):档不够 → FAIL + prompt + reason", () => {
    const r = resolveGate([row({ status: "todo" })], "implement", "T001", false, envOf());
    expect(r.result.verdict).toBe("FAIL");
    expect(r.result.prompt).toContain("/scenarios");
    expect(r.reason).toContain("below required");
  });
  test("implement(code):档够但场景文件缺位 → FAIL(复式记账的第二半)", () => {
    const r = resolveGate([row()], "implement", "T001", false, envOf({ scenarioExists: () => false }));
    expect(r.result.verdict).toBe("FAIL");
    expect(r.reason).toContain("not found");
  });
  test("implement(non-code):跳过场景档,autoplan 放行即 PASS", () => {
    const r = resolveGate([row({ status: "todo", track: "non-code" })], "implement", "T001", false, envOf());
    expect(r.result.verdict).toBe("PASS");
    expect(r.code).toBe(false);
  });
  test("--code 显式 override 压过 track=non-code", () => {
    const r = resolveGate([row({ status: "todo", track: "non-code" })], "implement", "T001", true, envOf());
    expect(r.code).toBe(true);
    expect(r.result.verdict).toBe("FAIL"); // code 路径要求 scenarios 档
  });
  test("scenarios:autoplan PASS_WITH_CONCERNS 也放行", () => {
    const r = resolveGate([row({ status: "todo" })], "scenarios", "T001", false,
      envOf({ autoplanVerdict: "PASS_WITH_CONCERNS" }));
    expect(r.result.verdict).toBe("PASS");
  });
  test("scenarios:无判决行/FAIL 都不放(不默认放行)", () => {
    expect(resolveGate([row({ status: "todo" })], "scenarios", "T001", false,
      envOf({ autoplanVerdict: null })).result.verdict).toBe("FAIL");
    expect(resolveGate([row({ status: "todo" })], "scenarios", "T001", false,
      envOf({ autoplanVerdict: "FAIL" })).result.verdict).toBe("FAIL");
  });
  test("review:implement 档已盖 → PASS;todo → FAIL", () => {
    expect(resolveGate([row({ status: "implement" })], "review", "T001", false, envOf()).result.verdict).toBe("PASS");
    expect(resolveGate([row({ status: "todo" })], "review", "T001", false, envOf()).result.verdict).toBe("FAIL");
  });
  test("close 行任何门都关(已裁撤无工可开)", () => {
    const r = resolveGate([row({ status: "close" })], "implement", "T001", false, envOf());
    expect(r.result.verdict).toBe("FAIL");
    expect(r.reason).toContain("closed");
  });
  test("任务不存在 → row=null(调用方按 exit 2 处理)", () => {
    expect(resolveGate([row()], "implement", "T999", false, envOf()).row).toBeNull();
  });
  test("未知 phase → RangeError", () => {
    expect(() => resolveGate([row()], "bogus", "T001", false, envOf())).toThrow(RangeError);
  });
});

// ── 纯函数:buildContext(--json 上下文,与判决同源) ──
describe("buildContext", () => {
  test("PASS:字段齐(verdict/status/track/reason)", () => {
    const resolved = resolveGate([row()], "implement", "T001", false, envOf());
    const ctx = buildContext(resolved as Parameters<typeof buildContext>[0]);
    expect(ctx.verdict).toBe("PASS");
    expect(ctx.status).toBe("scenarios");
    expect(ctx.track).toBe("code");
    expect(ctx.reason).toBeNull();
    expect(Object.keys(ctx)).toEqual(["verdict", "status", "track", "reason"]);
  });
  test("FAIL:reason 透出", () => {
    const resolved = resolveGate([row({ status: "todo" })], "implement", "T001", false, envOf());
    const ctx = buildContext(resolved as Parameters<typeof buildContext>[0]);
    expect(ctx.verdict).toBe("FAIL");
    expect(ctx.reason).toContain("below required");
  });
});

// ── golden:PASS / FAIL / ERROR × 带/不带 --json ──
describe("golden: PASS", () => {
  test("不带 --json → exit 0, stdout 空;带 --json → JSON 上下文", async () => {
    const home = tmpHome([row()], { autoplan: "# A\n\nVerdict: PASS\n", scenarios: ["T001.md"] });
    try {
      const r1 = await run(home, ["implement", SLUG, REQ, "T001"]);
      expect(r1.code).toBe(0);
      expect(r1.out).toBe("");
      const r2 = await run(home, ["implement", SLUG, REQ, "T001", "--json"]);
      expect(r2.code).toBe(0);
      const j = JSON.parse(r2.out);
      expect(j.verdict).toBe("PASS");
      expect(j.status).toBe("scenarios");
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
});

describe("golden: FAIL", () => {
  test("不带 --json → exit 1, prompt 在 stdout;带 --json → JSON 在 stdout, prompt 落 stderr", async () => {
    const home = tmpHome([row({ status: "todo" })]);
    try {
      const r1 = await run(home, ["implement", SLUG, REQ, "T001"]);
      expect(r1.code).toBe(1);
      expect(r1.out.length).toBeGreaterThan(0);
      const r2 = await run(home, ["implement", SLUG, REQ, "T001", "--json"]);
      expect(r2.code).toBe(1);
      expect(JSON.parse(r2.out).verdict).toBe("FAIL");
      expect(r2.err.length).toBeGreaterThan(0);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
});

describe("golden: ERROR(exit 2)", () => {
  test("台账不存在 → exit 2;--json 吐 ledger-unreadable", async () => {
    const home = mkdtempSync(join(tmpdir(), "sf-gate-nohome-"));
    try {
      const r1 = await run(home, ["implement", SLUG, REQ, "T001"]);
      expect(r1.code).toBe(2);
      const r2 = await run(home, ["implement", SLUG, REQ, "T001", "--json"]);
      expect(r2.code).toBe(2);
      expect(JSON.parse(r2.out)).toEqual({ verdict: "ERROR", error: { code: "ledger-unreadable" } });
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
  test("台账有坏行 → exit 2(门禁路径硬失败,不在不完整的账上判)", async () => {
    const home = tmpHome([row()]);
    try {
      const reqDir = join(home, ".strictest-father", "projects", SLUG, REQ);
      writeFileSync(join(reqDir, "tasks.jsonl"), JSON.stringify(row()) + "\n{broken\n", "utf8");
      const r = await run(home, ["implement", SLUG, REQ, "T001", "--json"]);
      expect(r.code).toBe(2);
      expect(JSON.parse(r.out).error.code).toBe("ledger-unreadable");
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
  test("任务不存在 → exit 2;--json 吐 task-not-found", async () => {
    const home = tmpHome([row()]);
    try {
      const r = await run(home, ["implement", SLUG, REQ, "T999", "--json"]);
      expect(r.code).toBe(2);
      expect(JSON.parse(r.out)).toEqual({ verdict: "ERROR", error: { code: "task-not-found" } });
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
  test("需求号非法 → exit 2(严格闭集,不消毒改写)", async () => {
    const home = tmpHome([row()]);
    try {
      const r = await run(home, ["implement", SLUG, "..", "T001", "--json"]);
      expect(r.code).toBe(2);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
});

// ── split 相位:需求级门禁(只看 autoplan 判决,台账可不存在) ──
describe("golden: split phase", () => {
  test("autoplan Verdict: PASS → exit 0(台账还没出生也放行)", async () => {
    const home = mkdtempSync(join(tmpdir(), "sf-gate-split-"));
    try {
      const reqDir = join(home, ".strictest-father", "projects", SLUG, REQ);
      mkdirSync(reqDir, { recursive: true });
      writeFileSync(join(reqDir, "autoplan.md"), "# A\n\nVerdict: PASS\n", "utf8");
      expect((await run(home, ["split", SLUG, REQ])).code).toBe(0);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
  test("无 autoplan.md / Verdict: FAIL → exit 1", async () => {
    const home = mkdtempSync(join(tmpdir(), "sf-gate-split2-"));
    try {
      const reqDir = join(home, ".strictest-father", "projects", SLUG, REQ);
      mkdirSync(reqDir, { recursive: true });
      expect((await run(home, ["split", SLUG, REQ])).code).toBe(1);
      writeFileSync(join(reqDir, "autoplan.md"), "Verdict: FAIL\n", "utf8");
      const r = await run(home, ["split", SLUG, REQ, "--json"]);
      expect(r.code).toBe(1);
      expect(JSON.parse(r.out).verdict).toBe("FAIL");
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
});

// ── 退出码不受 --json 影响 ──
describe("verdictToExit", () => {
  test("PASS→0 / FAIL→1", () => {
    expect(verdictToExit("PASS")).toBe(0);
    expect(verdictToExit("FAIL")).toBe(1);
  });
});

// ── implement(non-code):不查场景,只查 autoplan 判决 ──
describe("resolveGate implement(non-code)", () => {
  test("autoplan 判决缺失 → FAIL 指回 /autoplan", () => {
    const r = resolveGate([row({ track: "non-code", status: "todo" })], "implement", "T001", false, envOf({ autoplanVerdict: null }));
    expect(r.result.verdict).toBe("FAIL");
    expect(r.reason).toContain("autoplan");
  });
  test("autoplan PASS → 放行(todo 档即可,无场景要求)", () => {
    const r = resolveGate([row({ track: "non-code", status: "todo" })], "implement", "T001", false, envOf({ scenarioExists: () => false }));
    expect(r.result.verdict).toBe("PASS");
  });
});
