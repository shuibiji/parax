/**
 * @fileoverview 计划流水台账(journal.jsonl)管理入口:报状态 + 记一条 + 取新文件名(多命令分发)。
 * 一次计划从 plan 到 review 的全程事件按时间追加在这里,不止评审。
 * 用法: bun journal.ts <cmd> ...
 *   status <plan-dir>  → 读 <branch>-journal.jsonl,返回 JSON {reviewed,decisions,primarySource}。夹不存在 → exit 1
 *   log <plan-dir> <json> → 追加一条记录。json 必含 {type,status},自动注入 plan_id + ts。
 *      非法 → exit 1
 *   name <type>        → 打印新判决文件名 <type>-<当前时间戳>.md(给评审 skill 落盘前取名用)
 * 机器侧只认 status(clean|issues_found);md 里的人话 VERDICT 行与这里无映射关系,不解析。
 * log 的 type ∈ {plan,plan-review,eng-review,review,autoplan-voices,outside-voice};autoplan 只产人读 summary md,
 * 批准后写子评审记录 via="autoplan"。name 额外允许 autoplan,用于生成 autoplan-<dt>.md。
 * journal.jsonl 放在项目级/<branch>-journal.jsonl;每条记录带 plan_id 区分属于哪次 plan。
 * 消费方:autoplan(合成)、cross-review-dedup(去重)、checklist-stats(命中率)。
 */
import { existsSync, mkdirSync } from "node:fs";
import { appendJsonl, expandTilde, readJsonl } from "../lib/fs.ts";
import { getTimestamp } from "../lib/timestamp.ts";
import { projectDir } from "../lib/paths.ts";

/** 单条发现的机器记录:指纹 + 处置动作 + 文件。跨评审去重靠它认"上次被跳过的发现"。 */
interface Finding {
  fingerprint: string;  // 稳定指纹,如 "file:line:category"
  action: string;       // skipped | fixed | auto-fixed
  file: string;         // 发现所在文件(去重时比对"该文件是否动过")
}

/** 单个审查清单的 dispatch 小结:是否派遣、发现数、严重度拆账。并行清单审查写入,落进 review 记录备查。 */
interface ChecklistSummary {
  dispatched: boolean;        // 本轮是否执行
  findings?: number;          // 总发现数(含 0 代表无发现)
  critical?: number;          // CRITICAL 发现数
  informational?: number;     // INFORMATIONAL 发现数
}

/** 评审记录:机器可读。plan_id/type/status/ts 必有;其余富字段对齐评审报告内容(可缺)。 */
interface Decision {
  plan_id: string;          // 属于哪次 plan(plan-dir 末段,即 plan-id)
  type: string;             // plan | plan-review | eng-review | review | autoplan-voices | outside-voice
  status: string;           // clean | issues_found
  ts: string;               // ISO 8601
  plan_type?: string;       // 仅 type=plan:工作类型 feature|fix|refactor(下游按它分流,不再重判)
  via?: string;             // 谁触发的(如 autoplan 替子评审落盘时记 "autoplan")
  unresolved?: number;      // 未决发现数
  critical_gaps?: number;   // 关键缺口数(计划评审用)
  issues_found?: number;    // 发现总数
  commit?: string;          // 评审时的 HEAD 短哈希(陈旧检测用)
  findings?: Finding[];     // per-finding 处置记录(cross-review-dedup 读它)
  critical?: number;        // 代码评审:未决 CRITICAL 发现数
  informational?: number;   // 代码评审:未决 INFORMATIONAL 发现数
  quality_score?: number;   // 代码评审:PR 质量评分
  checklists?: Record<string, ChecklistSummary>;  // 代码评审:各审查清单统计
  source?: string;          // autoplan-voices:双声源
  phase?: string;           // autoplan-voices:所属 review phase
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

/** 纯函数:把原始 checklists object 收成合法 Record<string, ChecklistSummary>。非对象/坏条目丢弃。 */
export function normalizeChecklists(raw: unknown): Record<string, ChecklistSummary> | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const src = raw as Record<string, unknown>;
  const out: Record<string, ChecklistSummary> = {};
  let hasValid = false;
  for (const [key, val] of Object.entries(src)) {
    if (val === null || typeof val !== "object" || Array.isArray(val)) {
      continue;
    }
    const s = val as Record<string, unknown>;
    if (typeof s.dispatched !== "boolean") {
      continue;
    }
    const entry: ChecklistSummary = { dispatched: s.dispatched };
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

const VALID_LOG_TYPES = new Set(["plan", "plan-review", "eng-review", "review", "autoplan-voices", "outside-voice"]);
const VALID_NAME_TYPES = new Set(["plan-review", "eng-review", "autoplan", "review"]);
const VALID_STATUSES = new Set(["clean", "issues_found"]);
// 评审类记录:用来判"这计划审过没"。plan/outside-voice/autoplan-voices 是过程记录,不算评审结论。
const REVIEW_TYPES = new Set(["plan-review", "eng-review", "review"]);
// primarySource 优先级:autoplan 批准后代写子评审记录,plan-review 作为主判决来源。
const TYPE_PRIORITY = ["plan-review"];

/** plan-id 格式:USER-BRANCH-YYYYMMDD-HHMMSS。从 plan-dir 末段提取。 */
function extractPlanId(planDirPath: string): string {
  const trimmed = planDirPath.replace(/\/+$/, "");
  const last = trimmed.lastIndexOf("/");
  return last === -1 ? trimmed : trimmed.slice(last + 1);
}

/** 从 plan-id 提取分支名:去掉 USER 前缀和 -YYYYMMDD-HHMMSS 后缀。 */
function extractBranch(planId: string): string {
  // plan-id = USER-BRANCH-YYYYMMDD-HHMMSS, 尾部 15 字符 = YYYYMMDD-HHMMSS
  let withoutSuffix = planId.slice(0, -15);
  // 去掉尾部的 - 分隔符
  while (withoutSuffix.endsWith("-")) {
    withoutSuffix = withoutSuffix.slice(0, -1);
  }
  // 去掉 USER 前缀(第一个 - 之前)
  const firstDash = withoutSuffix.indexOf("-");
  if (firstDash === -1) {
    return withoutSuffix;
  }
  return withoutSuffix.slice(firstDash + 1);
}

/** journal.jsonl 文件路径:项目级/<branch>-journal.jsonl。 */
function journalPath(slug: string, branch: string): string {
  return `${projectDir(slug)}/${branch}-journal.jsonl`;
}

/** 把一条原始记录收成 Decision:必有 type/status/ts,富字段按类型挑。形状不对 → null。 */
function toDecision(raw: unknown): Decision | null {
  if (raw === null || typeof raw !== "object") {
    return null;
  }
  const d = raw as Record<string, unknown>;
  if (typeof d.type !== "string" || typeof d.status !== "string" || typeof d.ts !== "string"
    || typeof d.plan_id !== "string") {
    return null;
  }
  const entry: Decision = { plan_id: d.plan_id, type: d.type, status: d.status, ts: d.ts };
  if (typeof d.plan_type === "string") { entry.plan_type = d.plan_type; }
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
  const checklists = normalizeChecklists(d.checklists);
  if (checklists) { entry.checklists = checklists; }
  if (typeof d.source === "string") { entry.source = d.source; }
  if (typeof d.phase === "string") { entry.phase = d.phase; }
  if (typeof d.consensus_confirmed === "number") { entry.consensus_confirmed = d.consensus_confirmed; }
  if (typeof d.consensus_disagree === "number") { entry.consensus_disagree = d.consensus_disagree; }
  return entry;
}

/** 读判决文件:每行 JSON.parse;坏行/缺字段跳过 + warn。文件不存在 → 空数组。 */
function readDecisions(path: string): Decision[] {
  // path 可能是 ~ 形式;统一交 readJsonl(经 fs.ts 展开 + 缺文件返回空),不在此裸用 existsSync。
  const result: Decision[] = [];
  for (const raw of readJsonl(path)) {
    const d = toDecision(raw);
    if (d) {
      result.push(d);
    } else {
      console.warn(`[journal] ${path}: skipped record with wrong shape (need plan_id/type/status/ts)`);
    }
  }
  return result;
}

/** 某 plan-dir 的判决状态:是否审过 + 各 type 最新判决 + 优先级最高的 primarySource。 */
function scanDecisions(planDirPath: string): DecisionState | null {
  if (!planDirPath || !existsSync(expandTilde(planDirPath))) {
    return null;
  }
  const planId = extractPlanId(planDirPath);
  // 从 plan-dir 推断 slug: planDirPath = .../projects/<slug>/<planId>
  const trimmed = planDirPath.replace(/\/+$/, "");
  const planIdx = trimmed.lastIndexOf(`/${planId}`);
  if (planIdx === -1) {
    return null;
  }
  const projPath = trimmed.slice(0, planIdx);
  const slugIdx = projPath.lastIndexOf("/");
  if (slugIdx === -1) {
    return null;
  }
  const slug = projPath.slice(slugIdx + 1);
  const branch = extractBranch(planId);
  const path = journalPath(slug, branch);
  const all = readDecisions(path);
  // 只取当前 plan_id 的记录
  const own = all.filter((d) => d.plan_id === planId);
  if (own.length === 0) {
    return { reviewed: false, decisions: [], primarySource: null };
  }
  // 每个 type 取 ts 最新的那条
  const byType = new Map<string, Decision>();
  for (const d of own) {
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
  // 审过没:必须有评审类记录且该类最新一条是 clean。plan 记录(及 voices)不算评审,不让它把 reviewed 顶成真。
  const reviewed = decisions.some((d) => REVIEW_TYPES.has(d.type) && d.status === "clean");
  return { reviewed, decisions, primarySource };
}

/** 追加一条判决。校验 plan-dir 绝对、type/status 合法;自动注入 plan_id 和 ts。 */
function logDecision(planDirPath: string, record: Record<string, unknown>): void {
  if (!planDirPath || planDirPath.trim().length === 0) {
    throw new Error("plan-dir is required (empty path would write journal.jsonl to wrong location)");
  }
  if (!planDirPath.startsWith("/") && !planDirPath.startsWith("~")) {
    throw new Error(`plan-dir "${planDirPath}" is not an absolute path (must start with / or ~)`);
  }
  if (typeof record.type !== "string" || !VALID_LOG_TYPES.has(record.type)) {
    throw new Error(`illegal type "${String(record.type)}" (allowed for log: ${[...VALID_LOG_TYPES].join("|")}; autoplan logs child reviews via="autoplan")`);
  }
  if (typeof record.status !== "string" || !VALID_STATUSES.has(record.status)) {
    throw new Error(`illegal status "${String(record.status)}" (allowed: ${[...VALID_STATUSES].join("|")})`);
  }
  const planId = extractPlanId(planDirPath);
  const branch = extractBranch(planId);
  // 从 planDirPath 反推 slug
  const trimmed = planDirPath.replace(/\/+$/, "");
  const planIdx = trimmed.lastIndexOf(`/${planId}`);
  const projPath = trimmed.slice(0, planIdx);
  const slugIdx = projPath.lastIndexOf("/");
  const slug = slugIdx === -1 ? "unknown" : projPath.slice(slugIdx + 1);

  const path = journalPath(slug, branch);
  // 确保项目目录存在(projPath 可能是 ~ 形式,先展开再建,否则会在 cwd 造字面 ~ 夹)
  mkdirSync(expandTilde(projPath), { recursive: true });
  // ts 由这里盖戳;plan_id 自动注入
  const entry = toDecision({ ...record, plan_id: planId, ts: new Date().toISOString() });
  if (!entry) {
    throw new Error("internal: validated record failed to normalize");
  }
  appendJsonl(path, entry);
}

/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "status": {
      const planDirPath = process.argv[3] ?? "";
      const state = scanDecisions(planDirPath);
      if (state === null) {
        process.stderr.write(`journal status: not a directory: "${planDirPath}"\n`);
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
        process.stderr.write(`journal log: invalid JSON: ${raw}\n`);
        return 1;
      }
      if (record === null || typeof record !== "object") {
        process.stderr.write("journal log: record must be a JSON object {type, status, ...}\n");
        return 1;
      }
      try {
        logDecision(planDirPath, record as Record<string, unknown>);
      } catch (e) {
        process.stderr.write(`journal log: ${(e as Error).message}\n`);
        return 1;
      }
      return 0;
    }
    case "name": {
      const type = process.argv[3] ?? "";
      if (!VALID_NAME_TYPES.has(type)) {
        process.stderr.write(`journal name: illegal type "${type}" (allowed: ${[...VALID_NAME_TYPES].join("|")})\n`);
        return 1;
      }
      process.stdout.write(`${type}-${getTimestamp()}.md`);
      return 0;
    }
    default: {
      process.stderr.write(`journal: unknown subcommand "${cmd}" (status|log|name)\n`);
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
