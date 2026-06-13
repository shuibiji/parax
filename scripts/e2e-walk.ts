#!/usr/bin/env bun
// e2e-walk.ts — 端到端管线走查(dev 工具):玩具需求把 plan→autoplan→split→scenarios→
// implement→review→组合并 整条链在真实文件系统 + 真实 git 仓上走一遍,每个检查点断言化。
// 三个岔路也走:supersede / 重拆(close+残引) / BLOCKED 重审。
// 消费方契约:全部断言过 → exit 0;任一断言挂 → 立即 exit 1 并指名检查点。
// 隔离:HOME 与 git 仓都建在临时目录,不碰真实数据;结束自动清理。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const HOME = mkdtempSync(join(tmpdir(), "sf-e2e-home-"));
const REPO = mkdtempSync(join(tmpdir(), "sf-e2e-repo-"));
const SLUG = "e2e-proj";

let step = 0;
/** 断言:不过即指名检查点退出(走查的"全检查点过"由此机器化)。 */
function check(name: string, ok: boolean, detail = ""): void {
  step++;
  if (!ok) {
    console.error(`✗ [${step}] ${name}${detail ? ` — ${detail}` : ""}`);
    cleanup();
    process.exit(1);
  }
  console.log(`✓ [${step}] ${name}`);
}

/** 跑一条 bin 命令(HOME 指向沙箱;cwd 缺省 = 玩具 git 仓)。 */
function run(args: string[], cwd: string = REPO): { code: number; out: string; err: string } {
  const r = Bun.spawnSync(["bun", ...args], {
    cwd, env: { ...process.env, HOME },
    stdout: "pipe", stderr: "pipe",
  });
  return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() };
}

/** git 便捷(参数数组,无插值)。 */
function git(args: string[]): { code: number; out: string } {
  const r = Bun.spawnSync(["git", ...args], { cwd: REPO, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString().trim() };
}

function bin(name: string): string { return join(ROOT, "bin", name); }
function reqDir(req: string): string { return join(HOME, ".strictest-father", "projects", SLUG, req); }

function cleanup(): void {
  rmSync(HOME, { recursive: true, force: true });
  rmSync(REPO, { recursive: true, force: true });
}

function main(): void {
  // ── 沙箱 git 仓(提交闸/合并门的物证层在它上面跑)──
  git(["init", "-q"]);
  git(["config", "user.email", "e2e@test"]);
  git(["config", "user.name", "e2e"]);
  writeFileSync(join(REPO, "README.md"), "toy\n");
  git(["add", "-A"]); git(["commit", "-qm", "init"]);

  // ── plan:需求号 + 建夹 + design.md 冻结 ──
  const an = run([bin("sf-requirement-init.ts"), SLUG, "FEAT", "e2e", "20260612-100000"]);
  check("plan: requirement id minted + folder created", an.code === 0 && an.out === "e2e-FEAT-20260612-100000", an.err);
  const REQ = an.out;
  const collision = run([bin("sf-requirement-init.ts"), SLUG, "FEAT", "e2e", "20260612-100000"]);
  check("plan: explicit-datetime collision refused (no silent merge)", collision.code !== 0);

  const design = `# Design: toy
\n## Problem Statement\np\n\n## Status Quo\ns\n\n## Existing Architecture\nhooks\n\n## Premises\n- ok\n\n## Cross-Model Perspective\nnone\n\n## Constraints\n- c\n\n## Narrowest Wedge\nslice\n\n## Approaches Considered\n- a\n\n## Recommended Approach\nchosen\n\n## Risks & Drawbacks\n- r\n\n## Dependencies\nnone\n\n## Open Questions\nnone\n`;
  writeFileSync(join(reqDir(REQ), ".draft-design.md"), design);
  const dv = run([bin("sf-design-validate.ts"), join(reqDir(REQ), ".draft-design.md")]);
  check("plan: draft validates", dv.code === 0, dv.out);
  // mv = 冻结时刻
  writeFileSync(join(reqDir(REQ), "design.md"), design);
  rmSync(join(reqDir(REQ), ".draft-design.md"));

  // ── split 门禁:无 autoplan 判决 → 关;FAIL → 关;PASS → 开 ──
  check("split gate shut without autoplan", run([bin("sf-phase-gate.ts"), "split", SLUG, REQ]).code === 1);
  writeFileSync(join(reqDir(REQ), "autoplan.md"), "# A\nInputs: x\n\nVerdict: FAIL\n\n## Split Record\n");
  check("split gate shut on Verdict: FAIL", run([bin("sf-phase-gate.ts"), "split", SLUG, REQ]).code === 1);
  writeFileSync(join(reqDir(REQ), "autoplan.md"),
    "# A\nInputs: x\n\nVerdict: PASS\n\n## Split Record\nFull-Verify: true\n");
  check("split gate open on Verdict: PASS", run([bin("sf-phase-gate.ts"), "split", SLUG, REQ]).code === 0);

  // ── split 落账:3 任务 2 组(T003 依赖 T002;T003 non-code) ──
  const t = (id: string, group: string, deps: string[], track: string): string => JSON.stringify({
    id, task_name: `task ${id}`, task_type: "feature", track, group, branch: null,
    dt: "20260612-100100", updated: "20260612-100100", deps,
    files: [`src/${id}.txt`], verify: ["true"], why: "toy", status: "todo", note: null,
  });
  const pt = bin("sf-tasks.ts");
  check("split: add T001", run([pt, "add", SLUG, REQ, t("T001", "g1", [], "code")]).code === 0);
  check("split: add T002", run([pt, "add", SLUG, REQ, t("T002", "g1", ["T001"], "code")]).code === 0);
  check("split: add T003 (non-code, dep T002)", run([pt, "add", SLUG, REQ, t("T003", "g2", ["T002"], "non-code")]).code === 0);
  check("split: duplicate id refused", run([pt, "add", SLUG, REQ, t("T001", "g1", [], "code")]).code !== 0);
  check("split: dep on ledger-external id refused",
    run([pt, "add", SLUG, REQ, t("T004", "g2", ["T099"], "code")]).code !== 0);
  check("split: validate green", run([pt, "validate", SLUG, REQ]).code === 0);

  // ── scenarios:门禁 + 场景文件 + 校验器 ──
  check("scenarios gate open (autoplan PASS)", run([bin("sf-phase-gate.ts"), "scenarios", SLUG, REQ, "T001"]).code === 0);
  mkdirSync(join(reqDir(REQ), "scenarios"), { recursive: true });
  writeFileSync(join(reqDir(REQ), "scenarios", "T001.md"),
    "# T001: task T001\n\n### S1 behaves\nGiven a\nWhen b\nThen c\n");
  check("scenario validates", run([bin("sf-scenarios-validate.ts"), join(reqDir(REQ), "scenarios", "T001.md")]).code === 0);
  writeFileSync(join(reqDir(REQ), "scenarios", "T002.md"), "# T001: wrong id\n\n### S1\nGiven a\nWhen b\nThen c\n");
  check("scenario title≠filename refused", run([bin("sf-scenarios-validate.ts"), join(reqDir(REQ), "scenarios", "T002.md")]).code === 1);
  writeFileSync(join(reqDir(REQ), "scenarios", "T002.md"), "# T002: task T002\n\n> Covered-by: T001\n");
  check("Covered-by reference accepted", run([bin("sf-scenarios-validate.ts"), join(reqDir(REQ), "scenarios", "T002.md")]).code === 0);

  // ── implement 门禁:复式记账(档 + 物证) ──
  check("implement gate shut at todo", run([bin("sf-phase-gate.ts"), "implement", SLUG, REQ, "T001"]).code === 1);
  check("stamp scenarios on T001", run([pt, "set-status", SLUG, REQ, "T001", "scenarios"]).code === 0);
  check("implement gate open (stamp + file)", run([bin("sf-phase-gate.ts"), "implement", SLUG, REQ, "T001"]).code === 0);
  check("non-code T003 skips scenarios (gate open at todo)",
    run([bin("sf-phase-gate.ts"), "implement", SLUG, REQ, "T003"]).code === 0);

  // ── 提交闸:领任务(净区)→ 干活 → 带号提交 → done 三件物证 ──
  check("set-branch stamps the group", run([pt, "set-branch", SLUG, REQ, "g1", "feat-g1"]).code === 0);
  check("claim T001 (clean worktree)", run([pt, "set-status", SLUG, REQ, "T001", "implement"]).code === 0);
  mkdirSync(join(REPO, "src"), { recursive: true });
  writeFileSync(join(REPO, "src", "T001.txt"), "work\n");
  check("claim T002 refused on dirty worktree", run([pt, "set-status", SLUG, REQ, "T002", "implement"]).code !== 0);
  // review 档与 done 闸:无评审文件 → 拒
  check("done refused before review file", run([pt, "set-status", SLUG, REQ, "T001", "review"]).code === 0
    && run([pt, "set-status", SLUG, REQ, "T001", "done"]).code !== 0);
  mkdirSync(join(reqDir(REQ), "reviews"), { recursive: true });
  // BLOCKED 岔路:判决 BLOCKED → done 拒;覆盖重写 APPROVE → 还差提交物证
  writeFileSync(join(reqDir(REQ), "reviews", "T001.md"), "# Review: T001\nVerdict: BLOCKED\n");
  check("done refused on Verdict: BLOCKED", run([pt, "set-status", SLUG, REQ, "T001", "done"]).code !== 0);
  writeFileSync(join(reqDir(REQ), "reviews", "T001.md"), "# Review: T001\nVerdict: APPROVE\n");
  check("done refused without tagged commit", run([pt, "set-status", SLUG, REQ, "T001", "done"]).code !== 0);
  git(["add", "-A"]); git(["commit", "-qm", `[${REQ}-T001] do the work`]);
  check("done stamps with all three evidences", run([pt, "set-status", SLUG, REQ, "T001", "done"]).code === 0);

  // ── 史书防篡:done 行的字段拒改 ──
  check("set-track on done row refused (history immutable)",
    run([pt, "set-track", SLUG, REQ, "T001", "non-code"]).code !== 0);
  check("set-deps on done row refused",
    run([pt, "set-deps", SLUG, REQ, "T001", "[]"]).code !== 0);

  // ── 重拆岔路:close 残引被堵 → 改 deps → close 过 ──
  check("close T002 refused (T003 depends on it)", run([pt, "set-status", SLUG, REQ, "T002", "close", "cut"]).code !== 0);
  check("set-deps T003 → []", run([pt, "set-deps", SLUG, REQ, "T003", "[]"]).code === 0);
  check("close T002 passes after deps fixed", run([pt, "set-status", SLUG, REQ, "T002", "close", "cut in re-split"]).code === 0);

  // ── 组合并门:g1 全 done(T002 close 除名)+ diff⊆files + Full-Verify ──
  const mg = run([bin("sf-merge-gate.ts"), SLUG, REQ, "g1", "--base", "HEAD"]);
  check("merge gate passes for g1", mg.code === 0, mg.err);
  // 越界改动 → 合并门拒
  writeFileSync(join(REPO, "stray.txt"), "x\n");
  git(["add", "-A"]); git(["commit", "-qm", `[${REQ}-T001] stray`]);
  const mg2 = run([bin("sf-merge-gate.ts"), SLUG, REQ, "g1", "--base", "HEAD~1"]);
  check("merge gate refuses out-of-scope diff", mg2.code === 1);

  // ── supersede 岔路:新需求 supersedes 旧需求,旧账未完行批量 close ──
  const an2 = run([bin("sf-requirement-init.ts"), SLUG, "CHANGE", "e2e", "20260612-110000"]);
  check("supersede: new requirement folder", an2.code === 0);
  const REQ2 = an2.out;
  writeFileSync(join(reqDir(REQ2), ".draft-design.md"), `---\nsupersedes: ${REQ}\n---\n${design}`);
  check("supersede: draft with header validates (target exists)",
    run([bin("sf-design-validate.ts"), join(reqDir(REQ2), ".draft-design.md"), SLUG]).code === 0);
  writeFileSync(join(reqDir(REQ2), ".bogus-draft.md"), `---\nsupersedes: e2e-FEAT-20990101-000000\n---\n${design}`);
  check("supersede: typo'd target refused when slug given",
    run([bin("sf-design-validate.ts"), join(reqDir(REQ2), ".bogus-draft.md"), SLUG]).code === 1);
  const cr = run([pt, "close-requirement", SLUG, REQ, `superseded by ${REQ2}`]);
  check("supersede: close-requirement sweeps all live rows atomically",
    cr.code === 0 && JSON.parse(cr.out).closed === 1, cr.out);
  check("supersede: close-requirement is idempotent (second run closes 0)",
    JSON.parse(run([pt, "close-requirement", SLUG, REQ, "again"]).out).closed === 0);

  // ── status 仪表盘:两需求态正确 + 烂尾态上报 ──
  const st = run([pt, "status", SLUG]);
  check("status runs", st.code === 0, st.err);
  const parsed = JSON.parse(st.out) as { requirements: { requirement: string; state: string }[] };
  const s1 = parsed.requirements.find((r) => r.requirement === REQ);
  const s2 = parsed.requirements.find((r) => r.requirement === REQ2);
  check("status: old requirement closed (all done/close)", s1?.state === "closed", JSON.stringify(s1));
  check("status: new requirement reported as planned-not-split (no ledger yet)",
    s2?.state === "planned-not-split" || s2?.state === "empty", JSON.stringify(s2));

  // ── 坏行双轨:门禁/写路径硬拒;status 容忍 + WARN ──
  const ledgerFile = join(reqDir(REQ), "tasks.jsonl");
  const original = readFileSync(ledgerFile, "utf8");
  writeFileSync(ledgerFile, original + "{broken\n");
  check("gate hard-fails on corrupt ledger", run([bin("sf-phase-gate.ts"), "review", SLUG, REQ, "T001"]).code === 2);
  check("write path hard-fails on corrupt ledger", run([pt, "set-status", SLUG, REQ, "T001", "done"]).code === 2);
  const st2 = run([pt, "status", SLUG]);
  check("status tolerates corrupt line with WARN", st2.code === 0 && st2.err.includes("WARN"));
  writeFileSync(ledgerFile, original);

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
