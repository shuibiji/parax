// sf-commit-check.ts — 可选第三闸:commit-msg hook 用的提交合法性检查。
// 用法:bun sf-commit-check.ts <slug> <req> <commit-msg-file>
// 判据:
//   ① 提交信息含 [需求号-Tnnn] 标记(组分支上的提交必须挂在某个任务名下)
//   ② 该任务行存在且 status = implement(只有开工中的任务能收提交)
//   ③ 暂存区改动 ⊆ 该任务 files[](目录条目按前缀;防提交夹带越界文件)
// 消费方契约:exit 0 = 放行;exit 1 = 拒;exit 2 = 台账/参数读不了。
// 装法(可选,文档化为 opt-in):.git/hooks/commit-msg 里调本脚本。
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tasksPath } from "../lib/paths.ts";
import { readText, expandTilde, readFileOrExit } from "../lib/store.ts";
import { parseJsonlLines } from "../lib/jsonl.ts";
import { withinScope } from "./sf-merge-gate.ts";
import type { PlanTask } from "../lib/plan-tasks.ts";

/** 报错退出(不返回)。 */
function die(msg: string, code: number): never {
  process.stderr.write(`sf-commit-check: ${msg}\n`);
  process.exit(code);
}

/** 从提交信息提取 [需求号-Tnnn] 的任务号(req 按字面匹配)。 */
export function extractTaskId(msg: string, req: string): string | null {
  const esc = req.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = msg.match(new RegExp(`\\[${esc}-(T\\d{3})\\]`));
  return m ? m[1]! : null;
}

function main(): void {
  const slug = process.argv[2] ?? "";
  const req = process.argv[3] ?? "";
  const msgFile = process.argv[4] ?? "";
  const msg = readFileOrExit(msgFile, "sf-commit-check"); // 读不了 → exit 2

  const id = extractTaskId(msg, req);
  if (!id) { die(`commit message must carry a [${req}-Tnnn] task tag`, 1); }

  let ledger: string;
  try { ledger = tasksPath(slug, req); } catch (e) { die((e as Error).message, 2); }
  if (!existsSync(expandTilde(ledger))) { die(`ledger not found: ${ledger}`, 2); }
  const { records, warnings } = parseJsonlLines(readText(ledger));
  if (warnings.length > 0) { die(`ledger corrupted: ${warnings.join("; ")}`, 2); }
  const row = (records as PlanTask[]).find((r) => r.id === id);
  if (!row) { die(`task "${id}" not in ledger`, 1); }
  if (row.status !== "implement") { die(`task "${id}" is ${row.status}, not implement — claim it first`, 1); }

  // 暂存区文件清单(hook 时点 = 即将入库的内容;参数数组,无插值)
  const r = spawnSync("git", ["diff", "--cached", "-z", "--name-only"], { encoding: "utf8" });
  if (r.status !== 0) { die("git diff --cached failed (not a git repo?)", 2); }
  const staged = r.stdout.split("\0").filter((l) => l.length > 0);
  const offenders = withinScope(staged, row.files);
  if (offenders.length > 0) {
    die(`staged files outside task "${id}" files[]: ${offenders.join(", ")}`, 1);
  }
  process.exit(0);
}

if (import.meta.main) { main(); }
