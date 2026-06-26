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
  // plan: 发号 + 建夹 + 写 plan.md
  const an = run([bin("plan-hash.ts"), "init", SLUG, "e2e-test", "e2e", "20260612-100000"]);
  check("plan id minted + folder created", an.code === 0 && an.out === "e2e-e2e-test-20260612-100000", an.err);
  const PID = an.out;

  const planContent = `# Plan: toy\n## Problem Statement\np\n## Status Quo\ns\n## Existing Architecture\nhooks\n## Premises\n- ok\n## Cross-Model Perspective\nnone\n## Constraints\n- c\n## Narrowest Wedge\nslice\n## Approaches Considered\n- a\n## Recommended Approach\nchosen\n## Risks & Drawbacks\n- r\n## Dependencies\nnone\n## Open Questions\nnone\n`;

  // 写盘:直接写 plan.md → 计算实质指纹(通过即可进入评审)
  writeFileSync(join(planDirPath(PID), "plan.md"), planContent);
  const dv = run([bin("plan-hash.ts"), "substance-hash", join(planDirPath(PID), "plan.md")]);
  check("plan.md hashes (substance fingerprint present)", dv.code === 0 && dv.out.length === 16, dv.out);

  // journal.jsonl 写入契约:autoplan 不是机器判决 type,不能写入
  const decDir = planDirPath(PID);
  check("autoplan is not a machine decision type", run([bin("journal-status.ts"), "log", decDir, '{"type":"autoplan","status":"clean"}']).code === 1);

  // scenarios: 不分组,平铺 `### S<n>` 块,每块 Given/When/Then
  const scenariosBody = `# Scenarios — ${PID}\n### S1: normal\nGiven a\nWhen b\nThen c\n`;
  writeFileSync(join(planDirPath(PID), "scenarios.md"), scenariosBody);
  check("scenarios validates (flat format)", run([bin("scenario-validate.ts"), "validate", join(planDirPath(PID), "scenarios.md")]).code === 0);

  // 缺 Given → 报错
  const badBody = `# Scenarios — ${PID}\n### S1: bad\nWhen b\nThen c\n`;
  writeFileSync(join(planDirPath(PID), "scenarios-bad.md"), badBody);
  check("scenarios rejects missing Given", run([bin("scenario-validate.ts"), "validate", join(planDirPath(PID), "scenarios-bad.md")]).code === 1);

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
