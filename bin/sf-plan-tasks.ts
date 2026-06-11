// sf-plan-tasks.ts — 总台账 plan-tasks.jsonl 的读写/校验/门禁 CLI。
// 用法:
//   add <slug> <json>                       新增一个 initiative 行(校验 + id 唯一)
//   set-status <slug> <id> <status>         推进 status(校验单调,后退/非法档拒)
//   set-track <slug> <id> <code|non-code>   修正工作轨道(autoplan 仲裁后对齐)
//   set-artifact <slug> <id> <key> <path>   回填某阶段产物指针(裸文件名自动加子目录前缀)
//   get <slug> <id>                         读某 initiative → stdout JSON
//   validate <slug>                         校验整文件 → {ok,errors};坏 → exit 1
//   gate <slug> <id> <minStatus> [key]      SC-8 门禁:status 达标 + 产物存在 → exit 0/1/2
// 消费方契约:成功 exit 0;校验/转换/找不到 → exit 1;路径/记录读不了 → exit 2。
// 台账是单点产物,所有改写前先备份 plan-tasks.jsonl.restore(C8)。
import { existsSync, copyFileSync } from "node:fs";
import { planTasksPath, projectDir } from "../lib/paths.ts";
import { readText, writeText, expandTilde } from "../lib/store.ts";
import { parseJsonlLines } from "../lib/jsonl.ts";
import {
  validatePlanTask, validatePlanTasks, canTransition, gateVerdict, isValidStatus, artifactPointer,
  ARTIFACT_KEYS, type PlanTask, type PlanStatus, type ArtifactKey,
} from "../lib/plan-tasks.ts";
import { TRACK_VALUES, type Track } from "../lib/design-header.ts";

/** 读全表(文件不存在 → 空表)。 */
function readTable(slug: string): PlanTask[] {
  const { records } = parseJsonlLines(readText(planTasksPath(slug)));
  return records as PlanTask[];
}

/** 写前备份(.restore)再写回整表(C8)。 */
function writeTable(slug: string, rows: PlanTask[]): void {
  const real = expandTilde(planTasksPath(slug));
  if (existsSync(real)) { copyFileSync(real, `${real}.restore`); }
  writeText(planTasksPath(slug), rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
}

/** 报错退出(不返回)。 */
function die(msg: string, code: number): never {
  process.stderr.write(`sf-plan-tasks: ${msg}\n`);
  process.exit(code);
}

function main(): void {
  const sub = process.argv[2] ?? "";
  const slug = process.argv[3] ?? "";

  switch (sub) {
    case "add": {
      let rec: PlanTask;
      try { rec = JSON.parse(process.argv[4] ?? "") as PlanTask; } catch { die("invalid JSON", 1); }
      const errs = validatePlanTask(rec);
      if (errs.length) { die(`illegal initiative: ${errs.join("; ")}`, 1); }
      const rows = readTable(slug);
      if (rows.some((r) => r.id === rec.id)) { die(`duplicate id "${rec.id}"`, 1); }
      rows.push(rec);
      writeTable(slug, rows);
      return;
    }
    case "set-status": {
      const id = process.argv[4] ?? "";
      const to = process.argv[5] ?? "";
      if (!isValidStatus(to)) { die(`illegal status "${to}"`, 1); }
      const rows = readTable(slug);
      const t = rows.find((r) => r.id === id);
      if (!t) { die(`initiative "${id}" not found`, 1); }
      if (!canTransition(t.status, to)) { die(`illegal transition ${t.status} → ${to}`, 1); }
      t.status = to as PlanStatus;
      writeTable(slug, rows);
      return;
    }
    case "set-track": {
      const id = process.argv[4] ?? "";
      const track = process.argv[5] ?? "";
      if (!(TRACK_VALUES as readonly string[]).includes(track)) { die(`illegal track "${track}" (allowed: ${TRACK_VALUES.join("|")})`, 1); }
      const rows = readTable(slug);
      const t = rows.find((r) => r.id === id);
      if (!t) { die(`initiative "${id}" not found`, 1); }
      t.track = track as Track;
      writeTable(slug, rows);
      return;
    }
    case "set-artifact": {
      const id = process.argv[4] ?? "";
      const key = process.argv[5] ?? "";
      const path = process.argv[6] ?? "";
      if (!(ARTIFACT_KEYS as readonly string[]).includes(key)) { die(`unknown artifact key "${key}"`, 1); }
      if (path.length === 0) { die("artifact path must be non-empty", 1); }
      const rows = readTable(slug);
      const t = rows.find((r) => r.id === id);
      if (!t) { die(`initiative "${id}" not found`, 1); }
      // 裸文件名自动归入该键的子目录(布局单一事实源在 lib,模板只传文件名)
      t.artifacts[key as ArtifactKey] = artifactPointer(key as ArtifactKey, path);
      writeTable(slug, rows);
      return;
    }
    case "get": {
      const id = process.argv[4] ?? "";
      const t = readTable(slug).find((r) => r.id === id);
      if (!t) { die(`initiative "${id}" not found`, 2); }
      process.stdout.write(JSON.stringify(t));
      return;
    }
    case "validate": {
      const { records, warnings } = parseJsonlLines(readText(planTasksPath(slug)));
      const errors = validatePlanTasks(records, warnings);
      process.stdout.write(JSON.stringify({ ok: errors.length === 0, errors }));
      process.exit(errors.length === 0 ? 0 : 1);
      return;
    }
    case "gate": {
      const id = process.argv[4] ?? "";
      const minStatus = process.argv[5] ?? "";
      const key = process.argv[6] ?? "";
      if (!isValidStatus(minStatus)) { die(`illegal minStatus "${minStatus}"`, 2); }
      const t = readTable(slug).find((r) => r.id === id);
      if (!t) { die(`initiative "${id}" not found`, 2); }
      const artifactKey = key.length ? (key as ArtifactKey) : null;
      if (artifactKey && !(ARTIFACT_KEYS as readonly string[]).includes(artifactKey)) { die(`unknown artifact key "${key}"`, 2); }
      const verdict = gateVerdict(t, minStatus as PlanStatus, artifactKey, (p) => existsSync(expandTilde(`${projectDir(slug)}/${p}`)));
      if (!verdict.ok) {
        process.stderr.write(`sf-plan-tasks: gate FAIL — ${verdict.reason}\n`);
        process.exit(1);
      }
      process.exit(0);
      return;
    }
    default:
      die(`unknown subcommand "${sub}" (add|set-status|set-track|set-artifact|get|validate|gate)`, 1);
  }
}

if (import.meta.main) { main(); }
