#!/usr/bin/env bun
// e2e-walk.ts — 端到端管线走查(dev 工具):plan→autoplan→scenarios 整链
// 在真实文件系统上走一遍,每个检查点断言化。
// 隔离:HOME 建在临时目录,不碰真实数据;结束自动清理。
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const HOME = mkdtempSync(join(tmpdir(), "sf-e2e-home-"));
const SLUG = "e2e-proj";

let step = 0;
function check(name: string, ok: boolean, detail = ""): void {
  step++;
  if (!ok) {
    console.error(`✗ [${step}] ${name}${detail ? ` — ${detail}` : ""}`);
    cleanup();
    process.exit(1);
  }
  console.log(`✓ [${step}] ${name}`);
}

function run(args: string[], cwd: string = ROOT): { code: number; out: string; err: string } {
  const r = Bun.spawnSync(["bun", ...args], {
    cwd, env: { ...process.env, HOME },
    stdout: "pipe", stderr: "pipe",
  });
  return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() };
}

function bin(name: string): string { return join(ROOT, "bin", name); }
function reqDir(req: string): string { return join(HOME, ".strictest-father", "projects", SLUG, req); }

function cleanup(): void {
  rmSync(HOME, { recursive: true, force: true });
}

function main(): void {
  // ── plan:需求号 + 建夹 + design.md 冻结 ──
  const an = run([bin("sf-requirement-init.ts"), SLUG, "feature", "e2e-test", "e2e", "20260612-100000"]);
  check("requirement id minted + folder created", an.code === 0 && an.out === "e2e-feature-e2e-test-20260612-100000", an.err);
  const REQ = an.out;

  const design = `# Design: toy\n## Problem Statement\np\n## Status Quo\ns\n## Existing Architecture\nhooks\n## Premises\n- ok\n## Cross-Model Perspective\nnone\n## Constraints\n- c\n## Narrowest Wedge\nslice\n## Approaches Considered\n- a\n## Recommended Approach\nchosen\n## Risks & Drawbacks\n- r\n## Dependencies\nnone\n## Open Questions\nnone\n`;

  writeFileSync(join(reqDir(REQ), ".draft-design.md"), design);
  const dv = run([bin("sf-design-validate.ts"), join(reqDir(REQ), ".draft-design.md")]);
  check("design draft validates", dv.code === 0, dv.out);
  writeFileSync(join(reqDir(REQ), "design.md"), design);
  rmSync(join(reqDir(REQ), ".draft-design.md"));

  // ── autoplan 门禁:scenarios gate 读 autoplan.md Verdict ──
  check("scenarios gate shut without autoplan", run([bin("sf-phase-gate.ts"), "scenarios", SLUG, REQ]).code === 1);
  writeFileSync(join(reqDir(REQ), "autoplan.md"), "# A\n\nVerdict: FAIL\n");
  check("scenarios gate shut on Verdict: FAIL", run([bin("sf-phase-gate.ts"), "scenarios", SLUG, REQ]).code === 1);
  writeFileSync(join(reqDir(REQ), "autoplan.md"), "# A\n\nVerdict: PASS\n");
  check("scenarios gate open on Verdict: PASS", run([bin("sf-phase-gate.ts"), "scenarios", SLUG, REQ]).code === 0);
  writeFileSync(join(reqDir(REQ), "autoplan.md"), "# A\n\nVerdict: PASS_WITH_CONCERNS\n");
  check("scenarios gate open on Verdict: PASS_WITH_CONCERNS", run([bin("sf-phase-gate.ts"), "scenarios", SLUG, REQ]).code === 0);

  // ── scenarios:新格式校验(需求级,4 段) ──
  const scenariosBody = `# Scenarios — ${REQ}\n## Happy Path\n### S1: normal\nGiven a\nWhen b\nThen c\n## Boundary\nnone\n## Failure\nnone\n## Invalid Input\nnone\n`;
  writeFileSync(join(reqDir(REQ), "scenarios.md"), scenariosBody);
  check("scenarios validates (new format)", run([bin("sf-scenarios-validate.ts"), join(reqDir(REQ), "scenarios.md")]).code === 0);

  // 缺段 → 报错
  const badBody = scenariosBody.replace("## Boundary\nnone\n", "");
  writeFileSync(join(reqDir(REQ), "scenarios-bad.md"), badBody);
  check("scenarios rejects missing section", run([bin("sf-scenarios-validate.ts"), join(reqDir(REQ), "scenarios-bad.md")]).code === 1);

  console.log(`\nALL ${step} CHECKPOINTS PASS`);
  cleanup();
}

if (import.meta.main) {
  try { main(); } catch (e) {
    console.error(`✗ walkthrough crashed: ${(e as Error).message}`);
    cleanup();
    process.exit(1);
  }
}
