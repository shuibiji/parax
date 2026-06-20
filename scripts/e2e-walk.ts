#!/usr/bin/env bun
/**
 * @fileoverview 端到端管线走查(dev 工具):plan→autoplan→scenarios 整链
 * 在真实文件系统上走一遍,每个检查点断言化。
 * 隔离:HOME 建在临时目录,不碰真实数据;结束自动清理。
 */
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
function planDirPath(planId: string): string { return join(HOME, ".strictest-father", "projects", SLUG, planId); }

function cleanup(): void {
  rmSync(HOME, { recursive: true, force: true });
}

function main(): void {
  // plan: 发号 + 建夹 + plan.md 冻结
  const an = run([bin("plan.ts"), "init", SLUG, "e2e-test", "e2e", "20260612-100000"]);
  check("plan id minted + folder created", an.code === 0 && an.out === "e2e-e2e-test-20260612-100000", an.err);
  const PID = an.out;

  const planContent = `# Plan: toy\n## Problem Statement\np\n## Status Quo\ns\n## Existing Architecture\nhooks\n## Premises\n- ok\n## Cross-Model Perspective\nnone\n## Constraints\n- c\n## Narrowest Wedge\nslice\n## Approaches Considered\n- a\n## Recommended Approach\nchosen\n## Risks & Drawbacks\n- r\n## Dependencies\nnone\n## Open Questions\nnone\n`;

  // 写盘:直接写 plan.md → validate → 通过即冻结
  writeFileSync(join(planDirPath(PID), "plan.md"), planContent);
  const dv = run([bin("plan.ts"), "validate", join(planDirPath(PID), "plan.md")]);
  check("plan.md validates (frozen on pass)", dv.code === 0, dv.out);

  // scenarios 门禁: 读 reviews.jsonl,重评审只新增不覆盖
  const decDir = planDirPath(PID);
  check("scenarios gate shut without any review（无 reviews.jsonl）", run([bin("phase-gate.ts"), "scenarios", SLUG, PID]).code === 1);
  // autoplan 只做人读 summary,不能作为机器判决 type 写入
  check("autoplan is not a machine decision type", run([bin("reviews.ts"), "log", decDir, '{"type":"autoplan","status":"clean"}']).code === 1);
  // 记一条 autoplan 代写的 plan-review issues_found 判决 → 门禁不开
  run([bin("reviews.ts"), "log", decDir, '{"type":"plan-review","status":"issues_found","via":"autoplan"}']);
  check("scenarios gate shut on plan-review=issues_found via autoplan", run([bin("phase-gate.ts"), "scenarios", SLUG, PID]).code === 1);
  // 再记一条更晚的 clean 判决 → 门禁应取最新 plan-review 放行
  run([bin("reviews.ts"), "log", decDir, '{"type":"plan-review","status":"clean","via":"autoplan"}']);
  check("re-review (later clean child review) opens the gate — latest wins", run([bin("phase-gate.ts"), "scenarios", SLUG, PID]).code === 0);
  // 双声审计是独立 type,即便更晚也不能覆盖 plan-review 门禁。
  run([bin("reviews.ts"), "log", decDir, '{"type":"autoplan-voices","status":"autoplan-voices","phase":"plan-review","via":"autoplan"}']);
  check("autoplan-voices audit log does not close an already-open gate", run([bin("phase-gate.ts"), "scenarios", SLUG, PID]).code === 0);

  // scenarios: 新格式校验(4 段)
  const scenariosBody = `# Scenarios — ${PID}\n## Happy Path\n### S1: normal\nGiven a\nWhen b\nThen c\n## Boundary\nnone\n## Failure\nnone\n## Invalid Input\nnone\n`;
  writeFileSync(join(planDirPath(PID), "scenarios.md"), scenariosBody);
  check("scenarios validates (new format)", run([bin("scenarios.ts"), "validate", join(planDirPath(PID), "scenarios.md")]).code === 0);

  // 缺段 → 报错
  const badBody = scenariosBody.replace("## Boundary\nnone\n", "");
  writeFileSync(join(planDirPath(PID), "scenarios-bad.md"), badBody);
  check("scenarios rejects missing section", run([bin("scenarios.ts"), "validate", join(planDirPath(PID), "scenarios-bad.md")]).code === 1);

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
