// sf-merge-gate.ts — 组合并门:脚本三连,全过才许把组分支合回主干。
// 用法:bun sf-merge-gate.ts <slug> <req> <group> [--base <ref>] [--json]   base 缺省 main
// 三连判据(全部物证,不信 LLM 自报):
//   ① 组内全部任务行 done(close 行不算组成员,裁撤即除名)
//   ② 分支 diff(base...HEAD)⊆ 组内任务 files 并集(目录条目按前缀算,防越界改动溜进合并)
//   ③ autoplan.md 的 Full-Verify 命令跑绿(全量回归;任务级 verify 窄快,合并回归宽全)
// 消费方契约:exit 0 = 三连全过;exit 1 = 任一不过;exit 2 = 台账/产物读不了。
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tasksPath, requirementDir } from "../lib/paths.ts";
import { readText, expandTilde } from "../lib/store.ts";
import { parseJsonlLines } from "../lib/jsonl.ts";
import { parseFullVerify } from "../lib/machine-lines.ts";
import { diffNameOnly } from "../lib/git-diff.ts";
import type { PlanTask } from "../lib/plan-tasks.ts";

/** 报错退出(不返回)。 */
function die(msg: string, code: number): never {
  process.stderr.write(`sf-merge-gate: ${msg}\n`);
  process.exit(code);
}

/** 改动文件是否落在任务 files 并集内:条目以 / 结尾按目录前缀匹配,否则精确匹配。 */
export function withinScope(changed: string[], allowed: string[]): string[] {
  const offenders: string[] = [];
  for (const f of changed) {
    const ok = allowed.some((a) => (a.endsWith("/") ? f.startsWith(a) : f === a));
    if (!ok) { offenders.push(f); }
  }
  return offenders;
}

function main(): void {
  const slug = process.argv[2] ?? "";
  const req = process.argv[3] ?? "";
  const group = process.argv[4] ?? "";
  const baseIdx = process.argv.indexOf("--base");
  const base = baseIdx >= 0 ? (process.argv[baseIdx + 1] ?? "main") : "main";
  const json = process.argv.includes("--json");

  let ledgerCanonical: string;
  let reqDir: string;
  try {
    ledgerCanonical = tasksPath(slug, req);
    reqDir = requirementDir(slug, req);
  } catch (e) { die((e as Error).message, 2); }
  if (!existsSync(expandTilde(ledgerCanonical))) { die(`ledger not found: ${ledgerCanonical}`, 2); }
  const { records, warnings } = parseJsonlLines(readText(ledgerCanonical));
  if (warnings.length > 0) { die(`ledger corrupted: ${warnings.join("; ")}`, 2); }
  const rows = (records as PlanTask[]).filter((r) => r.group === group);
  if (rows.length === 0) { die(`group "${group}" not found in ledger`, 2); }

  const fails: string[] = [];

  // ① 组内全 done(close 行除名不计)
  const members = rows.filter((r) => r.status !== "close");
  const notDone = members.filter((r) => r.status !== "done").map((r) => r.id);
  if (members.length === 0) { fails.push("group has no live tasks (all closed)"); }
  if (notDone.length > 0) { fails.push(`tasks not done: ${notDone.join(", ")}`); }

  // ② diff ⊆ files 并集
  const changed = diffNameOnly(base);
  const allowed = members.flatMap((r) => r.files);
  const offenders = withinScope(changed, allowed);
  if (offenders.length > 0) { fails.push(`changes outside task files: ${offenders.join(", ")}`); }

  // ③ Full-Verify 跑绿(命令来自 split 探测回填的机器行,无该行 = 缺前置不放行)
  const apPath = `${reqDir}/autoplan.md`;
  const cmd = existsSync(expandTilde(apPath)) ? parseFullVerify(readText(apPath)) : null;
  if (cmd === null) {
    fails.push("Full-Verify line missing in autoplan.md — run /split to backfill it");
  } else if (fails.length === 0) {
    // 前两连过了才跑回归(回归最贵,放最后);命令是 split 从构建配置探测的,经 shell 执行
    const r = spawnSync("sh", ["-c", cmd], { stdio: "inherit" });
    if (r.status !== 0) { fails.push(`Full-Verify failed (exit ${r.status}): ${cmd}`); }
  }

  if (json) {
    process.stdout.write(JSON.stringify({ verdict: fails.length === 0 ? "PASS" : "FAIL", fails }));
  } else if (fails.length > 0) {
    process.stderr.write(`sf-merge-gate: FAIL\n${fails.map((f) => `  - ${f}`).join("\n")}\n`);
  }
  process.exit(fails.length === 0 ? 0 : 1);
}

if (import.meta.main) { main(); }
