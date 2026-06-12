// sf-plan-tasks.ts — 需求夹台账 tasks.jsonl 的读写/校验 CLI。
// 定位参数 = slug + 需求号(一项目多本账,slug 不再唯一定位;需求号即夹名,供提交闸拼 [需求号-Tnnn])。
// 用法:
//   add <slug> <req> <json>                    新增一个任务行(整账校验通过才写)
//   set-status <slug> <req> <id> <status> [note]  推进 status(单调;close 先过残引检查)
//   set-track <slug> <req> <id> <code|non-code>   修正行级工作轨道
//   set-deps <slug> <req> <id> <json-array>       重拆时改前置(整账校验通过才写)
//   set-branch <slug> <req> <group> <branch>      组开工:同组所有行批量盖 branch
//   get <slug> <req> <id>                         读某任务行 → stdout JSON
//   validate <slug> <req>                         校验整账 → {ok,errors};坏 → exit 1
//   status <slug>                                 仪表盘:扫全部需求夹现算聚合(只读,不落盘)
// 消费方契约:成功 exit 0;校验/转换/找不到 → exit 1;台账读不了/坏行 → exit 2。
// 坏行语义(写路径):台账有坏行时一切读写拒绝执行——整表回写会静默抹掉坏行,须先人工把文件改好。
// 台账是单点产物,所有改写前先备份 tasks.jsonl.restore。
import { existsSync, copyFileSync, readdirSync } from "node:fs";
import { tasksPath, requirementDir, projectDir, isRequirementId } from "../lib/paths.ts";
import { readText, writeText, expandTilde } from "../lib/store.ts";
import { parseJsonlLines } from "../lib/jsonl.ts";
import { parseReviewVerdict } from "../lib/machine-lines.ts";
import { worktreeClean, hasCommitWithToken } from "../lib/git-diff.ts";
import {
  validatePlanTask, validatePlanTasks, canTransition, isValidStatus, closeBlockers, nowStamp,
  TRACK_VALUES, type PlanTask, type PlanStatus, type Track,
} from "../lib/plan-tasks.ts";

/** 报错退出(不返回)。 */
function die(msg: string, code: number): never {
  process.stderr.write(`sf-plan-tasks: ${msg}\n`);
  process.exit(code);
}

/** 台账路径(需求号非法 → exit 1)。 */
function ledgerPath(slug: string, req: string): string {
  try { return tasksPath(slug, req); } catch (e) { die((e as Error).message, 1); }
}

/** 读全表(文件不存在 → 空表;有坏行 → exit 2,先修文件再操作)。 */
function readTable(slug: string, req: string): PlanTask[] {
  const { records, warnings } = parseJsonlLines(readText(ledgerPath(slug, req)));
  if (warnings.length > 0) {
    die(`ledger corrupted, refusing to read/write (${warnings.join("; ")})`, 2);
  }
  return records as PlanTask[];
}

/** 整账校验 → 通过则备份(.restore)+写回;不通过 → exit 1 不落盘(先验后写)。 */
function writeTable(slug: string, req: string, rows: PlanTask[]): void {
  const errors = validatePlanTasks(rows, []);
  if (errors.length > 0) { die(`refusing to write illegal ledger: ${errors.join("; ")}`, 1); }
  const real = expandTilde(ledgerPath(slug, req));
  if (existsSync(real)) { copyFileSync(real, `${real}.restore`); }
  writeText(ledgerPath(slug, req), rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
}

/** 找行(不存在 → 按指定码退出)。 */
function mustFind(rows: PlanTask[], id: string, exitCode: number): PlanTask {
  const t = rows.find((r) => r.id === id);
  if (!t) { die(`task "${id}" not found`, exitCode); }
  return t;
}

function main(): void {
  const sub = process.argv[2] ?? "";
  const slug = process.argv[3] ?? "";
  const req = process.argv[4] ?? "";

  switch (sub) {
    case "add": {
      let rec: PlanTask;
      try { rec = JSON.parse(process.argv[5] ?? "") as PlanTask; } catch { die("invalid JSON", 1); }
      const errs = validatePlanTask(rec);
      if (errs.length) { die(`illegal task: ${errs.join("; ")}`, 1); }
      const rows = readTable(slug, req);
      if (rows.some((r) => r.id === rec.id)) { die(`duplicate id "${rec.id}"`, 1); }
      rows.push(rec);
      writeTable(slug, req, rows); // deps 引用/防环在整账校验里把关
      return;
    }
    case "set-status": {
      const id = process.argv[5] ?? "";
      const to = process.argv[6] ?? "";
      const note = process.argv[7];
      if (!isValidStatus(to)) { die(`illegal status "${to}"`, 1); }
      const rows = readTable(slug, req);
      const t = mustFind(rows, id, 1);
      if (!canTransition(t.status, to)) { die(`illegal transition ${t.status} → ${to}`, 1); }
      if (to === "close") {
        // 残引检查:有存活行依赖它则拒,必须同次重拆先改完依赖方 deps(堵"建在被裁前提上开工"的洞)
        const blockers = closeBlockers(rows, id);
        if (blockers.length > 0) {
          die(`cannot close "${id}": live tasks depend on it (${blockers.join(", ")}) — fix their deps first`, 1);
        }
      }
      if (to === "implement") {
        // 领任务闸:开工前工作区必须干净(上一个任务的活先提交完,防两任务改动搅在一起)
        if (!worktreeClean()) {
          die(`cannot claim "${id}": worktree not clean — commit or stash current changes first`, 1);
        }
      }
      if (to === "done") {
        // done 章三件物证,全部脚本可验,不信 LLM 自报:
        // ① reviews/{Tnnn}.md 顶格 Verdict: APPROVE(文件在场且最新判决放行)
        const reviewFile = expandTilde(`${requirementDir(slug, req)}/reviews/${id}.md`);
        if (!existsSync(reviewFile)) {
          die(`cannot stamp done on "${id}": reviews/${id}.md not found — run /review first`, 1);
        }
        const verdict = parseReviewVerdict(readText(`${requirementDir(slug, req)}/reviews/${id}.md`));
        if (verdict !== "APPROVE") {
          die(`cannot stamp done on "${id}": review verdict is ${verdict ?? "missing"} (need APPROVE)`, 1);
        }
        // ② git 历史有带 [需求号-任务号] 的提交(干了活必有提交)
        if (!hasCommitWithToken(`[${req}-${id}]`)) {
          die(`cannot stamp done on "${id}": no commit tagged [${req}-${id}] in git log`, 1);
        }
        // ③ 工作区干净(活已全部入库,没有漏提交的半成品)
        if (!worktreeClean()) {
          die(`cannot stamp done on "${id}": worktree not clean — commit everything first`, 1);
        }
      }
      t.status = to as PlanStatus;
      if (note !== undefined) { t.note = note; }
      t.updated = nowStamp();
      writeTable(slug, req, rows);
      return;
    }
    case "set-track": {
      const id = process.argv[5] ?? "";
      const track = process.argv[6] ?? "";
      if (!(TRACK_VALUES as readonly string[]).includes(track)) {
        die(`illegal track "${track}" (allowed: ${TRACK_VALUES.join("|")})`, 1);
      }
      const rows = readTable(slug, req);
      const t = mustFind(rows, id, 1);
      t.track = track as Track;
      t.updated = nowStamp();
      writeTable(slug, req, rows);
      return;
    }
    case "set-deps": {
      const id = process.argv[5] ?? "";
      let deps: string[];
      try { deps = JSON.parse(process.argv[6] ?? "") as string[]; } catch { die("invalid JSON array", 1); }
      const rows = readTable(slug, req);
      const t = mustFind(rows, id, 1);
      t.deps = deps;
      t.updated = nowStamp();
      writeTable(slug, req, rows); // 引用存在性/防环/残引在整账校验里把关
      return;
    }
    case "set-branch": {
      const group = process.argv[5] ?? "";
      const branch = process.argv[6] ?? "";
      if (branch.trim().length === 0) { die("branch must be non-empty", 1); }
      const rows = readTable(slug, req);
      const hit = rows.filter((r) => r.group === group);
      if (hit.length === 0) { die(`group "${group}" not found`, 1); }
      const stamp = nowStamp();
      for (const r of hit) { r.branch = branch; r.updated = stamp; } // 组=分支单位,同组同值
      writeTable(slug, req, rows);
      return;
    }
    case "get": {
      const id = process.argv[5] ?? "";
      const t = mustFind(readTable(slug, req), id, 2);
      process.stdout.write(JSON.stringify(t));
      return;
    }
    case "status": {
      // 仪表盘 = 账本是数据、命令是视图:现算不落盘。
      // 只读路径容忍坏行(跳过 + WARN 计数),与门禁/写路径的硬拒互补——
      // 一行坏不至于让整个项目查不了状态,但坏账绝不会被静默当好账用。
      const root = expandTilde(projectDir(slug));
      if (!existsSync(root)) {
        process.stdout.write(JSON.stringify({ requirements: [] }));
        return;
      }
      const out: Record<string, unknown>[] = [];
      const dirs = readdirSync(root, { withFileTypes: true })
        .filter((d) => d.isDirectory() && isRequirementId(d.name))
        .map((d) => d.name)
        .sort();
      for (const reqName of dirs) {
        const ledger = expandTilde(tasksPath(slug, reqName));
        const hasDesign = existsSync(`${expandTilde(requirementDir(slug, reqName))}/design.md`);
        if (!existsSync(ledger)) {
          // 卡拆分前的烂尾态:有设计无台账,必须显式上报(不然这种夹会从一切视图里隐身)
          out.push({ requirement: reqName, state: hasDesign ? "planned-not-split" : "empty", tasks: 0 });
          continue;
        }
        const { records, warnings } = parseJsonlLines(readText(tasksPath(slug, reqName)));
        const rows = records as PlanTask[];
        const byStatus: Record<string, number> = {};
        let lastUpdated = "";
        for (const r of rows) {
          byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
          if (r.updated > lastUpdated) { lastUpdated = r.updated; }
        }
        const settled = (byStatus["done"] ?? 0) + (byStatus["close"] ?? 0);
        out.push({
          requirement: reqName,
          state: rows.length > 0 && settled === rows.length ? "closed" : "in-progress",
          tasks: rows.length,
          done: byStatus["done"] ?? 0,
          byStatus,
          lastUpdated,
          ...(warnings.length > 0 ? { warnings: warnings.length } : {}),
        });
        for (const w of warnings) { process.stderr.write(`WARN ${reqName}: ${w}\n`); }
      }
      process.stdout.write(JSON.stringify({ requirements: out }));
      return;
    }
    case "validate": {
      const { records, warnings } = parseJsonlLines(readText(ledgerPath(slug, req)));
      const errors = validatePlanTasks(records, warnings);
      process.stdout.write(JSON.stringify({ ok: errors.length === 0, errors }));
      process.exit(errors.length === 0 ? 0 : 1);
      return;
    }
    default:
      die(`unknown subcommand "${sub}" (add|set-status|set-track|set-deps|set-branch|get|validate)`, 1);
  }
}

if (import.meta.main) { main(); }
