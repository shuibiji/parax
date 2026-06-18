/**
 * @fileoverview 判决文件(decisions.jsonl)管理入口:报状态 + 记日志 + 取新文件名(多命令分发)。
 * 用法: bun decisions.ts <cmd> ...
 *   status <plan-dir>  → 读 decisions.jsonl,返回 JSON {reviewed,decisions,primarySource}。夹不存在 → exit 1
 *   log <plan-dir> <type> <status> → 追加一行判决到 decisions.jsonl。非法 → exit 1
 *   name <type>        → 打印新判决文件名 <type>-<当前时间戳>.md(给评审 skill 落盘前取名用)
 * JSONL 规约:每行一条判决,按 ts 排序取最新;type ∈ {plan-review,eng-review,autoplan,review};
 * status ∈ {clean,issues_found,skipped}。消费方:phase-gate(读判决决定门禁)、autoplan(合成)。
 */
import { existsSync, readdirSync } from "node:fs";
import { appendJsonl, readJsonl } from "../lib/fs.ts";
import { getTimestamp } from "../lib/timestamp.ts";

/** 判决条目:机器可读,替代扫 md + 正则抽 Verdict 行。 */
interface Decision {
  type: string;   // plan-review | eng-review | autoplan | review
  status: string; // clean | issues_found | skipped
  ts: string;     // ISO 8601
}

/** 判决状态汇总 */
interface DecisionState {
  reviewed: boolean;
  decisions: Decision[];
  primarySource: string | null;
}

const VALID_TYPES = new Set(["plan-review", "eng-review", "autoplan", "review"]);
const VALID_STATUSES = new Set(["clean", "issues_found", "skipped"]);

/** verdict 值映射到 decisions.jsonl 的 status 字段。
 *  plan-review/eng-review/autoplan 的 PASS→clean, FAIL→issues_found。
 *  review 的 APPROVE→clean, BLOCKED→issues_found。
 *  PASS_WITH_CONCERNS→clean(通过但带关注项,仍放行)。 */
export function verdictToStatus(verdict: string): string {
  switch (verdict) {
    case "PASS": case "PASS_WITH_CONCERNS": case "APPROVE": return "clean";
    case "FAIL": case "BLOCKED": return "issues_found";
    default: throw new Error(`unknown verdict "${verdict}"`);
  }
}
// 与 phase-gate.ts 对齐:门禁只认 autoplan 和 plan-review
const TYPE_PRIORITY = ["autoplan", "plan-review"];

/** decisions.jsonl 文件路径 */
function decisionsPath(planDirPath: string): string {
  return `${planDirPath}/decisions.jsonl`;
}

/** 读判决文件:每行 JSON.parse;坏行跳过 + warn。文件不存在 → 空数组。 */
function readDecisions(planDirPath: string): Decision[] {
  const path = decisionsPath(planDirPath);
  if (!existsSync(path)) {
    return [];
  }
  const result: Decision[] = [];
  for (const raw of readJsonl(path)) {
    if (raw === null || typeof raw !== "object") {
      console.warn(`[decisions] ${path}: skipped non-object record (got ${raw === null ? "null" : typeof raw})`);
      continue;
    }
    const d = raw as Record<string, unknown>;
    if (typeof d.type === "string" && typeof d.status === "string" && typeof d.ts === "string") {
      result.push({ type: d.type, status: d.status, ts: d.ts });
    } else {
      console.warn(`[decisions] ${path}: skipped record with wrong shape (missing type/status/ts fields)`);
    }
  }
  return result;
}

/** 某 plan-dir 的判决状态:是否审过 + 各 type 最新判决 + 优先级最高的 primarySource。 */
function scanDecisions(planDirPath: string): DecisionState | null {
  if (!planDirPath || !existsSync(planDirPath)) {
    return null;
  }
  const all = readDecisions(planDirPath);
  if (all.length === 0) {
    return { reviewed: false, decisions: [], primarySource: null };
  }
  // 每个 type 取 ts 最新的那条
  const byType = new Map<string, Decision>();
  for (const d of all) {
    const prev = byType.get(d.type);
    if (!prev || d.ts > prev.ts) {
      byType.set(d.type, d);
    }
  }
  const decisions = [...byType.values()];
  // 按优先级挑 primarySource
  let primarySource: string | null = null;
  for (const type of TYPE_PRIORITY) {
    const d = byType.get(type);
    if (d && d.status === "clean") {
      primarySource = type;
      break;
    }
  }
  return { reviewed: decisions.length > 0, decisions, primarySource };
}

/** 追加一条判决到 decisions.jsonl */
function logDecision(planDirPath: string, type: string, status: string): void {
  if (!planDirPath || planDirPath.trim().length === 0) {
    throw new Error("plan-dir is required (empty path would write decisions.jsonl to wrong location)");
  }
  if (planDirPath.startsWith(".") && !planDirPath.startsWith("./")) {
    throw new Error(`plan-dir "${planDirPath}" looks like a relative path — must be an absolute path`);
  }
  if (!VALID_TYPES.has(type)) {
    throw new Error(`illegal type "${type}" (allowed: ${[...VALID_TYPES].join("|")})`);
  }
  if (!VALID_STATUSES.has(status)) {
    throw new Error(`illegal status "${status}" (allowed: ${[...VALID_STATUSES].join("|")})`);
  }
  const entry: Decision = { type, status, ts: new Date().toISOString() };
  appendJsonl(decisionsPath(planDirPath), entry);
}

/** 一份评审文件条目:种类 + 时间戳 + 文件名。 */
interface ReviewFile {
  type: string;
  dt: string;
  file: string;
}

/** 解析评审文件名 `<type>-<YYYYMMDD-HHMMSS>.md` → {type, dt, file};不符规约 → null。 */
export function parseReviewFile(name: string): ReviewFile | null {
  const m = name.match(/^(.+)-(\d{8}-\d{6})\.md$/);
  if (!m) {
    return null;
  }
  return { type: m[1]!, dt: m[2]!, file: name };
}

/** 从一堆文件名里,每个 type 取时间戳最大的那份(= 最新评审)。非评审文件忽略。 */
export function getLatestReviews(names: string[]): ReviewFile[] {
  const byType = new Map<string, ReviewFile>();
  for (const name of names) {
    const r = parseReviewFile(name);
    if (!r) {
      continue;
    }
    const prev = byType.get(r.type);
    if (!prev || r.dt > prev.dt) {
      byType.set(r.type, r);
    }
  }
  return [...byType.values()];
}

/** 剥掉围栏代码块,用于判决行解析前预处理。 */
export function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

/** 判决值类型。 */
export type ReviewVerdict = "PASS" | "PASS_WITH_CONCERNS" | "FAIL" | "APPROVE" | "BLOCKED";

/** 从评审文件正文解析顶格 Verdict 行。0 或多条 → null。 */
export function parseReviewVerdict(text: string): ReviewVerdict | null {
  const hits = [...stripFences(text).matchAll(/^Verdict: (PASS_WITH_CONCERNS|PASS|FAIL|APPROVE|BLOCKED)$/gm)];
  return hits.length === 1 ? (hits[0]![1]! as ReviewVerdict) : null;
}

/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "status": {
      const planDirPath = process.argv[3] ?? "";
      const state = scanDecisions(planDirPath);
      if (state === null) {
        process.stderr.write(`decisions status: not a directory: "${planDirPath}"\n`);
        return 1;
      }
      process.stdout.write(JSON.stringify(state));
      return 0;
    }
    case "log": {
      const planDirPath = process.argv[3] ?? "";
      const type = process.argv[4] ?? "";
      const raw = process.argv[5] ?? "";
      // 接受两种输入:verdict(PASS/FAIL/APPROVE...)或 status(clean/issues_found...)
      // verdict→status 自动映射: PASS/PASS_WITH_CONCERNS/APPROVE→clean, FAIL/BLOCKED→issues_found
      const status = VALID_STATUSES.has(raw) ? raw : (() => {
        try { return verdictToStatus(raw); } catch { return ""; }
      })();
      try {
        logDecision(planDirPath, type, status);
      } catch (e) {
        process.stderr.write(`decisions log: ${(e as Error).message}\n`);
        return 1;
      }
      return 0;
    }
    case "name": {
      const type = process.argv[3] ?? "";
      if (!VALID_TYPES.has(type)) {
        process.stderr.write(`decisions name: illegal type "${type}" (allowed: ${[...VALID_TYPES].join("|")})\n`);
        return 1;
      }
      process.stdout.write(`${type}-${getTimestamp()}.md`);
      return 0;
    }
    default: {
      process.stderr.write(`decisions: unknown subcommand "${cmd}" (status|log|name)\n`);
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
