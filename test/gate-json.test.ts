// gate-json.test.ts — sf-phase-gate(台账驱动)的纯逻辑 + CLI golden(三态 × 带/不带 --json)。
// CLI 用例通过覆盖 HOME 指向临时台账,不碰真实数据。
import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verdictToExit, resolveGate, buildContext } from "../bin/sf-phase-gate.ts";
import type { PlanTask } from "../lib/plan-tasks.ts";

const BIN = join(import.meta.dir, "..", "bin", "sf-phase-gate.ts");
const SLUG = "gate-json-proj";

const row = (over: Partial<PlanTask> = {}): PlanTask => ({
  id: "I1", title: "x", dt: "20260611", status: "scenarios-ready",
  artifacts: { autoplan: "autoplan.md", scenarios: "scenarios.md" }, ...over,
});

/** 建临时 HOME + 台账(+ 在场产物文件),返回 HOME 与清理句柄。 */
function tmpHome(rows: PlanTask[], artifactFiles: string[]): string {
  const home = mkdtempSync(join(tmpdir(), "sf-gate-home-"));
  const proj = join(home, ".strictest-father", "projects", SLUG);
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(proj, "plan-tasks.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
  for (const f of artifactFiles) { writeFileSync(join(proj, f), "x", "utf8"); }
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
  const exists = (p: string): boolean => ["autoplan.md", "scenarios.md", "implement.md", "review.md"].includes(p);

  test("implement(code):scenarios-ready 档 + scenarios 在场 → PASS", () => {
    const r = resolveGate([row()], "implement", "I1", false, exists);
    expect(r.result.verdict).toBe("PASS");
    expect(r.reason).toBeNull();
  });
  test("implement(code):档不够 → FAIL + prompt + reason", () => {
    const r = resolveGate([row({ status: "reviewed" })], "implement", "I1", false, exists);
    expect(r.result.verdict).toBe("FAIL");
    expect(r.result.prompt).toContain("/autoplan");
    expect(r.reason).toContain("below required");
  });
  test("implement(non-code):track=non-code 跳过场景档,reviewed + autoplan 即 PASS", () => {
    const r = resolveGate([row({ status: "reviewed", track: "non-code", artifacts: { autoplan: "autoplan.md" } })], "implement", "I1", false, exists);
    expect(r.result.verdict).toBe("PASS");
    expect(r.code).toBe(false);
  });
  test("--code 显式 override 压过 track=non-code", () => {
    const r = resolveGate([row({ status: "reviewed", track: "non-code" })], "implement", "I1", true, exists);
    expect(r.code).toBe(true);
    expect(r.result.verdict).toBe("FAIL"); // code 路径要求 scenarios-ready
  });
  test("产物指针在但文件不存在 → FAIL(双校验的第二半)", () => {
    const r = resolveGate([row({ artifacts: { autoplan: "autoplan.md", scenarios: "missing.md" } })], "implement", "I1", false, exists);
    expect(r.result.verdict).toBe("FAIL");
    expect(r.reason).toContain("not found");
  });
  test("initiative 不存在 → row=null(调用方按 exit 2 处理)", () => {
    expect(resolveGate([row()], "implement", "I9", false, exists).row).toBeNull();
  });
  test("未知 phase → RangeError", () => {
    expect(() => resolveGate([row()], "bogus", "I1", false, exists)).toThrow(RangeError);
  });
});

// ── 纯函数:buildContext(--json 上下文,与判决同源) ──
describe("buildContext", () => {
  const exists = (): boolean => true;
  test("PASS:字段齐(verdict/status/track/artifacts/reason)", () => {
    const resolved = resolveGate([row()], "implement", "I1", false, exists);
    const ctx = buildContext(resolved as Parameters<typeof buildContext>[0]);
    expect(ctx.verdict).toBe("PASS");
    expect(ctx.status).toBe("scenarios-ready");
    expect(ctx.track).toBe("code");
    expect(ctx.artifacts).toEqual({ autoplan: "autoplan.md", scenarios: "scenarios.md" });
    expect(ctx.reason).toBeNull();
    expect(Object.keys(ctx)).toEqual(["verdict", "status", "track", "artifacts", "reason"]);
  });
  test("FAIL:reason 透出", () => {
    const resolved = resolveGate([row({ status: "planning" })], "implement", "I1", false, exists);
    const ctx = buildContext(resolved as Parameters<typeof buildContext>[0]);
    expect(ctx.verdict).toBe("FAIL");
    expect(ctx.reason).toContain("below required");
  });
});

// ── golden:PASS / FAIL / ERROR × 带/不带 --json ──
describe("golden: PASS", () => {
  test("不带 --json → exit 0, stdout 空;带 --json → JSON 上下文", async () => {
    const home = tmpHome([row()], ["autoplan.md", "scenarios.md"]);
    try {
      const r1 = await run(home, ["implement", SLUG, "I1"]);
      expect(r1.code).toBe(0);
      expect(r1.out).toBe("");
      const r2 = await run(home, ["implement", SLUG, "I1", "--json"]);
      expect(r2.code).toBe(0);
      const j = JSON.parse(r2.out);
      expect(j.verdict).toBe("PASS");
      expect(j.artifacts.scenarios).toBe("scenarios.md");
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
});

describe("golden: FAIL", () => {
  test("不带 --json → exit 1, prompt 在 stdout;带 --json → JSON 在 stdout, prompt 落 stderr", async () => {
    const home = tmpHome([row({ status: "planning" })], []);
    try {
      const r1 = await run(home, ["implement", SLUG, "I1"]);
      expect(r1.code).toBe(1);
      expect(r1.out.length).toBeGreaterThan(0);
      const r2 = await run(home, ["implement", SLUG, "I1", "--json"]);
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
      const r1 = await run(home, ["implement", SLUG, "I1"]);
      expect(r1.code).toBe(2);
      const r2 = await run(home, ["implement", SLUG, "I1", "--json"]);
      expect(r2.code).toBe(2);
      expect(JSON.parse(r2.out)).toEqual({ verdict: "ERROR", error: { code: "ledger-unreadable" } });
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
  test("initiative 不存在 → exit 2;--json 吐 initiative-not-found", async () => {
    const home = tmpHome([row()], []);
    try {
      const r = await run(home, ["implement", SLUG, "I9", "--json"]);
      expect(r.code).toBe(2);
      expect(JSON.parse(r.out)).toEqual({ verdict: "ERROR", error: { code: "initiative-not-found" } });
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
