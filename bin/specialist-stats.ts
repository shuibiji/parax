/**
 * @fileoverview 专家命中率台账(specialist-stats.jsonl)管理:记一次派发 + 汇总命中率给自适应门控。
 * 用法: bun specialist-stats.ts <cmd> ...
 *   log <json>  → 追加一条派发记录 {specialist,findings}。非法 → exit 1
 *   stats       → 读全量,按专家汇总 dispatches/findings,打标签(GATE_CANDIDATE/NEVER_GATE/ACTIVE)
 * 一条派发 = 一个专家在一次评审里跑了一遍 + 它这次找到几个发现。findings=0 的派发是门控信号。
 * 消费方:review-army(读 stats 决定跳哪个专家;每轮评审后回写各专家 findings 数)。
 */
import { appendJsonl, readJsonl } from "../lib/fs.ts";
import { DATA_ROOT } from "../lib/paths.ts";

/** 一次专家派发:谁、这次找到几个发现、时间。 */
interface DispatchRecord {
  specialist: string;
  findings: number;
  ts: string;
}

/** 某专家的汇总:总派发数、总发现数、门控标签。 */
interface SpecialistAgg {
  specialist: string;
  dispatches: number;
  findings: number;
  tag: "GATE_CANDIDATE" | "NEVER_GATE" | "ACTIVE";
}

/** 保险类专家:即便长期 0 发现也永不门控(security/data-migration 是兜底)。 */
const NEVER_GATE = new Set(["security", "data-migration"]);
/** 门控阈值:派发够多次却一个发现都没有 → 候选跳过。 */
const GATE_MIN_DISPATCHES = 10;

/** specialist-stats.jsonl 路径(跨项目全局命中率)。 */
function statsPath(): string {
  return `${DATA_ROOT}/specialist-stats.jsonl`;
}

/** 读派发记录:每行 JSON,坏行/缺字段跳过 + warn。 */
function readDispatches(): DispatchRecord[] {
  const result: DispatchRecord[] = [];
  for (const raw of readJsonl(statsPath())) {
    if (raw === null || typeof raw !== "object") {
      continue;
    }
    const r = raw as Record<string, unknown>;
    if (typeof r.specialist === "string" && typeof r.findings === "number" && typeof r.ts === "string") {
      result.push({ specialist: r.specialist, findings: r.findings, ts: r.ts });
    }
  }
  return result;
}

/** 纯汇总:一堆派发记录 → 每专家 dispatches/findings + 门控标签。可注入供测试。 */
export function aggregateStats(records: DispatchRecord[]): SpecialistAgg[] {
  const byName = new Map<string, { dispatches: number; findings: number }>();
  for (const r of records) {
    const prev = byName.get(r.specialist) ?? { dispatches: 0, findings: 0 };
    prev.dispatches += 1;
    prev.findings += r.findings;
    byName.set(r.specialist, prev);
  }
  const out: SpecialistAgg[] = [];
  for (const [specialist, { dispatches, findings }] of byName) {
    out.push({ specialist, dispatches, findings, tag: gateTag(specialist, dispatches, findings) });
  }
  return out.sort((a, b) => a.specialist.localeCompare(b.specialist));
}

/** 门控判定:保险类永不门控;派发够多且零发现 → 候选跳过;否则照常。 */
function gateTag(specialist: string, dispatches: number, findings: number): SpecialistAgg["tag"] {
  if (NEVER_GATE.has(specialist)) {
    return "NEVER_GATE";
  }
  if (dispatches >= GATE_MIN_DISPATCHES && findings === 0) {
    return "GATE_CANDIDATE";
  }
  return "ACTIVE";
}

/** 追加一条派发记录。specialist 非空 + findings 为非负整数,否则抛。 */
function logDispatch(raw: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`invalid JSON: ${raw}`);
  }
  if (parsed === null || typeof parsed !== "object") {
    throw new Error("record must be a JSON object {specialist, findings}");
  }
  const r = parsed as Record<string, unknown>;
  if (typeof r.specialist !== "string" || r.specialist.trim().length === 0) {
    throw new Error("specialist is required (non-empty string)");
  }
  if (typeof r.findings !== "number" || !Number.isInteger(r.findings) || r.findings < 0) {
    throw new Error("findings is required (non-negative integer)");
  }
  const entry: DispatchRecord = { specialist: r.specialist, findings: r.findings, ts: new Date().toISOString() };
  appendJsonl(statsPath(), entry);
}

/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "log": {
      try {
        logDispatch(process.argv[3] ?? "");
      } catch (e) {
        process.stderr.write(`specialist-stats log: ${(e as Error).message}\n`);
        return 1;
      }
      return 0;
    }
    case "stats": {
      const agg = aggregateStats(readDispatches());
      for (const a of agg) {
        process.stdout.write(`${a.specialist}: dispatches=${a.dispatches} findings=${a.findings} [${a.tag}]\n`);
      }
      return 0;
    }
    default: {
      process.stderr.write(`specialist-stats: unknown subcommand "${cmd}" (log|stats)\n`);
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
