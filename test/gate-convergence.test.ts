// gate-convergence.test.ts — I3/D3:门禁单源收敛。
// 目标:有头文档用 status 单调序判决(权威),无头退 section 模式(向后兼容);
//      退出码路径与 --json 路径同源(永不背离)。
// 复刻 bug:旧 buildContext 用 header.verdicts[phase],而 runGate 从不读 verdicts、
//      且无 "implement"/"case-review" verdict 键 → --json 在正常文档上误判 FAIL。
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildContext } from "../bin/sf-phase-gate.ts";

const BIN = join(import.meta.dir, "..", "bin", "sf-phase-gate.ts");

// status 单调序文档(verdicts 故意留空 —— 门禁判据不应依赖 verdicts)
function doc(status: string, extra = ""): string {
  return `---
status: ${status}
type: feature
verdicts: {}
artifacts: {scenarios: s.md, tasks: null}
---
# Design: x
## Approach Assessment
ok
${extra}`;
}
// 无 scenarios artifact 的文档(测 implement code 路径)
function docNoScenarios(status: string): string {
  return `---
status: ${status}
type: feature
verdicts: {}
artifacts: {}
---
# Design: x
## Approach Assessment
ok
`;
}

async function run(args: string[]): Promise<{ code: number; out: string }> {
  const proc = Bun.spawn(["bun", BIN, ...args], { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(proc.stdout).text();
  const code = await proc.exited;
  return { code, out: out.trim() };
}

// ── header 模式:status 单调序判据(不读 verdicts) ──
describe("header-mode gate keys on status rank, not verdicts[phase]", () => {
  // bug 复刻:scenarios-ready + 空 verdicts + --json implement 应 PASS(旧逻辑 FAIL)
  test("implement(code): status=scenarios-ready, verdicts={} → PASS", () => {
    expect(buildContext("implement", doc("scenarios-ready"), true).verdict).toBe("PASS");
  });
  test("implement(code): status=reviewed 且无 scenarios artifact → FAIL(场景未就绪)", () => {
    expect(buildContext("implement", docNoScenarios("reviewed"), true).verdict).toBe("FAIL");
  });
  test("implement(code): status=reviewed 即便有 scenarios artifact 仍 FAIL(单源只认 status)", () => {
    // doc() 始终带 artifacts.scenarios;status=reviewed < scenarios-ready → 仍 FAIL。
    // 光有产物指针 ≠ case-review 已验场景就绪;status 才是权威。
    expect(buildContext("implement", doc("reviewed"), true).verdict).toBe("FAIL");
  });
  test("implement(non-code): status=reviewed → PASS(非代码不需场景)", () => {
    expect(buildContext("implement", docNoScenarios("reviewed"), false).verdict).toBe("PASS");
  });
  test("implement: status=planning → FAIL(未审)", () => {
    expect(buildContext("implement", docNoScenarios("planning"), false).verdict).toBe("FAIL");
  });
  test("case-review: status=reviewed → PASS;planning → FAIL", () => {
    expect(buildContext("case-review", doc("reviewed"), false).verdict).toBe("PASS");
    expect(buildContext("case-review", doc("planning"), false).verdict).toBe("FAIL");
  });
  test("review: status=implemented → PASS;scenarios-ready → FAIL", () => {
    expect(buildContext("review", doc("implemented"), false).verdict).toBe("PASS");
    expect(buildContext("review", doc("scenarios-ready"), false).verdict).toBe("FAIL");
  });
  test("reflect(code): status=review-passed → PASS;implemented → FAIL", () => {
    expect(buildContext("reflect", doc("review-passed"), true).verdict).toBe("PASS");
    expect(buildContext("reflect", doc("implemented"), true).verdict).toBe("FAIL");
  });
  test("reflect(non-code): status=reviewed → PASS", () => {
    expect(buildContext("reflect", doc("reviewed"), false).verdict).toBe("PASS");
  });
});

// ── 无头文档:header 强制,直接 FAIL ──
describe("headerless doc → FAIL (header is required, no section fallback)", () => {
  const SECTION_ONLY = `# Design: x\n## Approach Assessment\nok\n## Implementation Notes\ndone\n`;
  test("有段落但无 YAML 头 → FAIL(段落不再当判据)", () => {
    expect(buildContext("implement", SECTION_ONLY, false).verdict).toBe("FAIL");
    expect(buildContext("review", SECTION_ONLY, false).verdict).toBe("FAIL");
  });
  test("无头 → warnings 说明 header required", () => {
    const w = buildContext("implement", SECTION_ONLY, false).warnings;
    expect(w.some((s) => s.includes("header is required"))).toBe(true);
  });
  test("无头 → 产物引用为 null(无头不解析)", () => {
    const ctx = buildContext("implement", SECTION_ONLY, false);
    expect(ctx.scenariosFile).toBeNull();
    expect(ctx.tasksSource).toBeNull();
  });
  test("有头 → 不记 warning", () => {
    expect(buildContext("implement", doc("scenarios-ready"), true).warnings).toEqual([]);
  });
});

// ── 退出码路径 == --json 路径(同源,SC-3 强化) ──
describe("exit-code path verdict == --json path verdict (single source)", () => {
  test("scenarios-ready 文档:两路径都 PASS(exit 0)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sf-conv-"));
    const path = join(dir, "d.md");
    writeFileSync(path, doc("scenarios-ready"), "utf8");
    try {
      const plain = await run(["implement", path, "--code"]);
      const json = await run(["implement", path, "--code", "--json"]);
      expect(plain.code).toBe(0);
      expect(json.code).toBe(0);
      expect(JSON.parse(json.out).verdict).toBe("PASS");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test("planning 文档:两路径都 FAIL(exit 1)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sf-conv-"));
    const path = join(dir, "d.md");
    writeFileSync(path, docNoScenarios("planning"), "utf8");
    try {
      const plain = await run(["implement", path]);
      const json = await run(["implement", path, "--json"]);
      expect(plain.code).toBe(1);
      expect(json.code).toBe(1);
      expect(JSON.parse(json.out).verdict).toBe("FAIL");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
