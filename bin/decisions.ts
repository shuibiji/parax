/**
 * @fileoverview 判决文件(decisions.jsonl)管理入口:报状态 + 记日志 + 取新文件名(多命令分发)。
 * 用法: bun decisions.ts <cmd> ...
 *   status <plan-dir>  → 读 decisions.jsonl,返回 JSON {reviewed,decisions,primarySource}。夹不存在 → exit 1
 *   log <plan-dir> <json> → 追加一条判决。json 必含 {type,status},可带 via/unresolved/critical_gaps/issues_found/commit/findings/critical/informational/quality_score/specialists。非法 → exit 1
 *   name <type>        → 打印新判决文件名 <type>-<当前时间戳>.md(给评审 skill 落盘前取名用)
 * 机器侧只认 status(clean|issues_found|skipped);md 里的人话 Verdict 行与这里无映射关系,不解析。
 * log 的 type ∈ {plan-review,eng-review,review};autoplan 只产人读 summary md,批准后写子评审记录 via="autoplan"。
 * name 的 type 额外允许 autoplan,用于生成 autoplan-<dt>.md。
 * 消费方:phase-gate(读判决决定门禁)、autoplan(合成)。
 */
import { existsSync } from "node:fs";
import { appendJsonl, readJsonl } from "../lib/fs.ts";
import { getTimestamp } from "../lib/timestamp.ts";

/** 单条发现的机器记录:指纹 + 处置动作 + 文件。跨评审去重靠它认"上次被跳过的发现"。 */
interface Finding {
  fingerprint: string;  // 稳定指纹,如 "file:line:category"
  action: string;       // skipped | fixed | auto-fixed
  file: string;         // 发现所在文件(去重时比对"该文件是否动过")
}

/** 单个 expert 的 dispatch 小结:是否派遣、发现数、严重度拆账。review-army 写,review-dashboard 读。 */
interface SpecialistSummary {
  dispatched: boolean;        // 本轮是否执行
  findings?: number;          // 总发现数(含 0 代表无发现)
  critical?: number;          // CRITICAL 发现数
  informational?: number;     // INFORMATIONAL 发现数
}

/** 判决条目:机器可读。type/status/ts 必有;其余富字段对齐评审报告内容(可缺)。 */
interface Decision {
  type: string;            // plan-review | eng-review | review
  status: string;          // clean | issues_found | skipped
  ts: string;              // ISO 8601
  via?: string;            // 谁触发的(如 autoplan 替子评审落盘时记 "autoplan")
  unresolved?: number;     // 未决发现数
  critical_gaps?: number;  // 关键缺口数(计划评审用)
  issues_found?: number;   // 发现总数
  commit?: string;         // 评审时的 HEAD 短哈希(陈旧检测用)
  findings?: Finding[];    // per-finding 处置记录(cross-review-dedup 读它)
  critical?: number;       // 代码评审:未决 CRITICAL 发现数
  informational?: number;  // 代码评审:未决 INFORMATIONAL 发现数
  quality_score?: number;  // 代码评审:PR 质量评分
  specialists?: Record<string, SpecialistSummary>;  // 代码评审:各 expert 统计
  source?: string;               // autoplan-voices:双声源(codex+subagent|codex-only|subagent-only|unavailable)
  phase?: string;                // autoplan-voices:所属 review phase
  consensus_confirmed?: number;  // autoplan-voices:双声一致的维度数
  consensus_disagree?: number;   // autoplan-voices:双声分歧的维度数
}

const VALID_ACTIONS = new Set(["skipped", "fixed", "auto-fixed"]);

/** 纯函数:把原始 findings 收成合法 Finding[]。非数组/坏元素丢弃。可注入供测试。 */
export function normalizeFindings(raw: unknown): Finding[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: Finding[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== "object") {
      continue;
    }
    const f = item as Record<string, unknown>;
    if (typeof f.fingerprint === "string" && typeof f.file === "string"
      && typeof f.action === "string" && VALID_ACTIONS.has(f.action)) {
      out.push({ fingerprint: f.fingerprint, action: f.action, file: f.file });
    }
  }
  return out;
}

/** 纯函数:把原始 specialists object 收成合法 Record<string, SpecialistSummary>。非对象/坏条目丢弃。 */
export function normalizeSpecialists(raw: unknown): Record<string, SpecialistSummary> | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const src = raw as Record<string, unknown>;
  const out: Record<string, SpecialistSummary> = {};
  let hasValid = false;
  for (const [key, val] of Object.entries(src)) {
    if (val === null || typeof val !== "object" || Array.isArray(val)) {
      continue;
    }
    const s = val as Record<string, unknown>;
    if (typeof s.dispatched !== "boolean") {
      continue;
    }
    const entry: SpecialistSummary = { dispatched: s.dispatched };
    if (typeof s.findings === "number") { entry.findings = s.findings; }
    if (typeof s.critical === "number") { entry.critical = s.critical; }
    if (typeof s.informational === "number") { entry.informational = s.informational; }
    out[key] = entry;
    hasValid = true;
  }
  return hasValid ? out : undefined;
}

/** 判决状态汇总 */
interface DecisionState {
  reviewed: boolean;
  decisions: Decision[];
  primarySource: string | null;
}

const VALID_LOG_TYPES = new Set(["plan-review", "eng-review", "review", "autoplan-voices"]);
const VALID_NAME_TYPES = new Set(["plan-review", "eng-review", "autoplan", "review"]);
const VALID_STATUSES = new Set(["clean", "issues_found", "skipped", "autoplan-voices"]);
// 与 phase-gate.ts 对齐:门禁只认 plan-review;autoplan 只负责批准后代写子评审记录。
const TYPE_PRIORITY = ["plan-review"];

/** decisions.jsonl 文件路径 */
function decisionsPath(planDirPath: string): string {
  return `${planDirPath}/decisions.jsonl`;
}

/** 把一条原始记录收成 Decision:必有 type/status/ts,富字段按类型挑。形状不对 → null。 */
function toDecision(raw: unknown): Decision | null {
  if (raw === null || typeof raw !== "object") {
    return null;
  }
  const d = raw as Record<string, unknown>;
  if (typeof d.type !== "string" || typeof d.status !== "string" || typeof d.ts !== "string") {
    return null;
  }
  const entry: Decision = { type: d.type, status: d.status, ts: d.ts };
  if (typeof d.via === "string") { entry.via = d.via; }
  if (typeof d.commit === "string") { entry.commit = d.commit; }
  if (typeof d.unresolved === "number") { entry.unresolved = d.unresolved; }
  if (typeof d.critical_gaps === "number") { entry.critical_gaps = d.critical_gaps; }
  if (typeof d.issues_found === "number") { entry.issues_found = d.issues_found; }
  if (typeof d.critical === "number") { entry.critical = d.critical; }
  if (typeof d.informational === "number") { entry.informational = d.informational; }
  if (typeof d.quality_score === "number") { entry.quality_score = d.quality_score; }
  const findings = normalizeFindings(d.findings);
  if (findings.length > 0) { entry.findings = findings; }
  const specialists = normalizeSpecialists(d.specialists);
  if (specialists) { entry.specialists = specialists; }
  if (typeof d.source === "string") { entry.source = d.source; }
  if (typeof d.phase === "string") { entry.phase = d.phase; }
  if (typeof d.consensus_confirmed === "number") { entry.consensus_confirmed = d.consensus_confirmed; }
  if (typeof d.consensus_disagree === "number") { entry.consensus_disagree = d.consensus_disagree; }
  return entry;
}

/** 读判决文件:每行 JSON.parse;坏行/缺字段跳过 + warn。文件不存在 → 空数组。 */
function readDecisions(planDirPath: string): Decision[] {
  const path = decisionsPath(planDirPath);
  if (!existsSync(path)) {
    return [];
  }
  const result: Decision[] = [];
  for (const raw of readJsonl(path)) {
    const d = toDecision(raw);
    if (d) {
      result.push(d);
    } else {
      console.warn(`[decisions] ${path}: skipped record with wrong shape (need type/status/ts)`);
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

/** 追加一条判决。校验 plan-dir 绝对、type/status 合法;富字段经 toDecision 过滤。 */
function logDecision(planDirPath: string, record: Record<string, unknown>): void {
  if (!planDirPath || planDirPath.trim().length === 0) {
    throw new Error("plan-dir is required (empty path would write decisions.jsonl to wrong location)");
  }
  if (planDirPath.startsWith(".") && !planDirPath.startsWith("./")) {
    throw new Error(`plan-dir "${planDirPath}" looks like a relative path — must be an absolute path`);
  }
  if (typeof record.type !== "string" || !VALID_LOG_TYPES.has(record.type)) {
    throw new Error(`illegal type "${String(record.type)}" (allowed for log: ${[...VALID_LOG_TYPES].join("|")}; autoplan logs child reviews via=\"autoplan\")`);
  }
  if (typeof record.status !== "string" || !VALID_STATUSES.has(record.status)) {
    throw new Error(`illegal status "${String(record.status)}" (allowed: ${[...VALID_STATUSES].join("|")})`);
  }
  // ts 由这里盖戳,忽略传入的 ts;其余富字段经 toDecision 收型
  const entry = toDecision({ ...record, ts: new Date().toISOString() });
  if (!entry) {
    throw new Error("internal: validated record failed to normalize");
  }
  appendJsonl(decisionsPath(planDirPath), entry);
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
      const raw = process.argv[4] ?? "";
      let record: unknown;
      try {
        record = JSON.parse(raw);
      } catch {
        process.stderr.write(`decisions log: invalid JSON: ${raw}\n`);
        return 1;
      }
      if (record === null || typeof record !== "object") {
        process.stderr.write("decisions log: record must be a JSON object {type, status, ...}\n");
        return 1;
      }
      try {
        logDecision(planDirPath, record as Record<string, unknown>);
      } catch (e) {
        process.stderr.write(`decisions log: ${(e as Error).message}\n`);
        return 1;
      }
      return 0;
    }
    case "name": {
      const type = process.argv[3] ?? "";
      if (!VALID_NAME_TYPES.has(type)) {
        process.stderr.write(`decisions name: illegal type "${type}" (allowed: ${[...VALID_NAME_TYPES].join("|")})\n`);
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
