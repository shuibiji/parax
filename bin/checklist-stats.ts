/**
 * @fileoverview 审查清单命中率:从评审台账(journal.jsonl)现算各清单命中率,喂给自适应门控。
 * 用法: bun checklist-stats.ts stats <slug>
 *   读项目下所有 <branch>-journal.jsonl,抽每条记录的 checklists 字段,按清单汇总 dispatches/findings,
 *   打标签(GATE_CANDIDATE/NEVER_GATE/ACTIVE)。无独立存储——派生视图,journal.jsonl 是唯一真相源。
 * 消费方:并行清单审查(读 stats 决定跳哪份清单)。
 */
import { existsSync, readdirSync } from "node:fs";
import { expandTilde, readJsonl } from "../lib/fs.ts";
import { isPlanId, projectDir } from "../lib/paths.ts";

/** 某清单的汇总:总派发数、总发现数、门控标签。 */
export interface ChecklistAggregate {
  checklist: string;
  dispatches: number;
  findings: number;
  tag: "GATE_CANDIDATE" | "NEVER_GATE" | "ACTIVE";
}

/** 一次清单派发:哪份清单 + 这次找到几个发现(从评审记录的 checklists 字段摊平而来)。 */
interface Dispatch {
  checklist: string;
  findings: number;
}

/** 保险类清单:即便长期 0 发现也永不门控(兜底检查,跳过风险大于运行成本)。 */
export const INSURANCE_CHECKLISTS = new Set(["security", "data-migration"]);
/** 门控阈值:派发够多次却一个发现都没有 → 候选跳过。 */
const GATE_MIN_DISPATCHES = 10;

/** 门控判定:保险类永不门控;派发够多且零发现 → 候选跳过;否则照常。 */
function gateTag(checklist: string, dispatches: number, findings: number): ChecklistAggregate["tag"] {
  if (INSURANCE_CHECKLISTS.has(checklist)) {
    return "NEVER_GATE";
  }
  if (dispatches >= GATE_MIN_DISPATCHES && findings === 0) {
    return "GATE_CANDIDATE";
  }
  return "ACTIVE";
}

/** 纯汇总:派发列表 → 每清单 dispatches/findings + 门控标签。可注入供测试。 */
export function aggregateStats(dispatches: Dispatch[]): ChecklistAggregate[] {
  const byName = new Map<string, { dispatches: number; findings: number }>();
  for (const d of dispatches) {
    const prev = byName.get(d.checklist) ?? { dispatches: 0, findings: 0 };
    prev.dispatches += 1;
    prev.findings += d.findings;
    byName.set(d.checklist, prev);
  }
  const out: ChecklistAggregate[] = [];
  for (const [checklist, agg] of byName) {
    out.push({ checklist, dispatches: agg.dispatches, findings: agg.findings, tag: gateTag(checklist, agg.dispatches, agg.findings) });
  }
  return out.sort((a, b) => a.checklist.localeCompare(b.checklist));
}

/** 纯函数:把评审记录摊平成派发列表。只算 checklists 里 dispatched=true 的清单。可注入供测试。 */
export function dispatchesFromReviews(records: unknown[]): Dispatch[] {
  const out: Dispatch[] = [];
  for (const raw of records) {
    if (raw === null || typeof raw !== "object") {
      continue;
    }
    const checklists = (raw as Record<string, unknown>).checklists;
    if (checklists === null || typeof checklists !== "object") {
      continue;
    }
    for (const [name, info] of Object.entries(checklists as Record<string, unknown>)) {
      if (info === null || typeof info !== "object") {
        continue;
      }
      const i = info as Record<string, unknown>;
      if (i.dispatched === true) {
        out.push({ checklist: name, findings: typeof i.findings === "number" ? i.findings : 0 });
      }
    }
  }
  return out;
}

/** 读项目下每个计划夹里的 journal.jsonl,摊平成派发列表。项目夹缺失 → 空。
 *  台账按计划落在 <projectDir>/<plan-id>/journal.jsonl,故需下探一层,不在顶层平铺。 */
function readProjectDispatches(slug: string): Dispatch[] {
  const dir = expandTilde(projectDir(slug));
  if (!existsSync(dir)) {
    return [];
  }
  const records: unknown[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    // 只读合法计划夹的台账;杂目录(非 plan-id)即便含 journal.jsonl 也不算进命中率,
    // 否则会污染门控、令相关清单在评审时被错误跳过。
    if (!entry.isDirectory() || !isPlanId(entry.name)) {
      continue;
    }
    const journal = `${dir}/${entry.name}/journal.jsonl`;
    if (existsSync(journal)) {
      for (const raw of readJsonl(journal)) {
        records.push(raw);
      }
    }
  }
  return dispatchesFromReviews(records);
}

/** 某项目当前命中率(派生入口):读 journal.jsonl → 摊平 → 汇总。选清单脚本与本 CLI 共用。 */
export function checklistStats(slug: string): ChecklistAggregate[] {
  return aggregateStats(readProjectDispatches(slug));
}

/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "stats": {
      const slug = process.argv[3] ?? "";
      if (slug.trim().length === 0) {
        process.stderr.write("checklist-stats stats: <slug> is required\n");
        return 1;
      }
      const agg = checklistStats(slug);
      for (const a of agg) {
        process.stdout.write(`${a.checklist}: dispatches=${a.dispatches} findings=${a.findings} [${a.tag}]\n`);
      }
      return 0;
    }
    default: {
      process.stderr.write(`checklist-stats: unknown subcommand "${cmd}" (stats)\n`);
      return 1;
    }
  }
}

function main(): void {
  process.exit(dispatch(process.argv[2] ?? ""));
}

if (import.meta.main) {
  main();
}
