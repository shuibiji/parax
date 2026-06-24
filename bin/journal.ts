/**
 * @fileoverview 计划流水台账(journal.jsonl)管理入口:报状态 + 记一条 + 取新文件名(多命令分发)。
 * 一次计划从 plan 到 review 的全程事件按时间追加在这里,不止评审。
 * 用法: bun journal.ts <cmd> ...
 *   status <plan-dir>  → 读 <plan-dir>/journal.jsonl,返回 JSON {reviewed,decisions,primarySource}。夹不存在 → exit 1
 *   log <plan-dir> <json> → 向 <plan-dir>/journal.jsonl 追加一条。json 必含 {type,status},自动注入 plan_id + ts。
 *      建议带 commit(via git rev-parse --short HEAD)和 via("standalone"|"autoplan"),用于陈旧检测和来源区分。
 *      非法 → exit 1
 *   name <type>        → 打印新文件名 <type>-<当前时间戳>.md。仅允许 "review"(实现后评审仍独立落盘);
 *      plan-review / eng-review / autoplan 已改为直接 Edit plan.md 的 ## REVIEW REPORT 段,不调 name。
 * 机器侧只认 status(clean|issues_found);md 里的人话 VERDICT 行与这里无映射关系,不解析。
 * log 的 type ∈ {plan,plan-review,eng-review,review,autoplan-voices,outside-voice};autoplan 批准后
 * 统一写子评审记录 via="autoplan"。journal.jsonl 放在 plan-dir 内与 plan.md 同级。
 * 消费方:autoplan(合成)、cross-review-dedup(去重)、checklist-stats(命中率)、phase-gate(下游闸门)。
 */
import { existsSync, mkdirSync } from "node:fs";
import { appendJsonl, expandTilde, parseJsonlLines, readText } from "../lib/fs.ts";
import { getTimestamp } from "../lib/timestamp.ts";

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
  commit?: string;          // 评审时的 HEAD 短哈希(展示评审后又新增几个提交,git 层陈旧提示)
  plan_hash?: string;       // 评审审定时的 plan 实质指纹(planBodyHash);plan 内容陈旧检测,与 commit 正交
  findings?: Finding[];     // per-finding 处置记录(cross-review-dedup 读它)
  critical?: number;        // 代码评审:未决 CRITICAL 发现数
  informational?: number;   // 代码评审:INFORMATIONAL 发现数(非阻塞备注,clean 时可为正)
  quality_score?: number;   // 代码评审:PR 质量评分
  checklists?: Record<string, ChecklistSummary>;  // 代码评审:各审查清单统计
  source?: string;          // autoplan-voices:双声源
  phase?: string;           // autoplan-voices:所属 review phase
  consensus_confirmed?: number;  // autoplan-voices:双声一致的维度数
  consensus_disagree?: number;   // autoplan-voices:双声分歧的维度数
  risk_accepted?: { by: string; reason: string; mitigations: string };  // 带风险放行:谁批/为什么/怎么补救(下游据此区分"放行"与"未决")
  [key: string]: unknown;   // 宽容读取:新增字段原样保留。plan 记录可带 discovery_ran/continues 等可选字段;无需改本接口,toDecision 的 spread 天然透传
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

/** 评审三态:none=一条评审记录都没有;issues=有评审但至少一类带未决;clean=有评审且每类最新都干净。
 *  确定性派生,供下游(如 scenarios)精确措辞,不必从 decisions 里自己猜。 */
type ReviewState = "none" | "issues" | "clean";

/** 判决状态汇总 */
interface DecisionState {
  reviewed: boolean;
  reviewState: ReviewState;
  hasCleanEngReview: boolean;   // latest type:"eng-review" 存在且 status:"clean"
  latestReviewClean: boolean;   // latest type:"review" 存在且真 clean(非矛盾);需求闭环判据
  malformedLines: number;       // 台账中被跳过的坏行数(JSON 语法坏 + 缺信封字段);>0 表示台账不可信
  engReviewPlanHash: string | null; // 最新 eng-review 审定时存的 plan 实质指纹;implement 据此判 plan 是否被改陈旧
  decisions: Decision[];
  primarySource: string | null;
}

const VALID_LOG_TYPES = new Set(["plan", "plan-review", "eng-review", "review", "autoplan-voices", "outside-voice"]);
const VALID_NAME_TYPES = new Set(["review"]);
const VALID_STATUSES = new Set(["clean", "issues_found"]);
// 评审类记录:用来判"这计划审过没"。plan/outside-voice/autoplan-voices 是过程记录,不算评审结论。
const REVIEW_TYPES = new Set(["plan-review", "eng-review", "review"]);
// primarySource 优先级:autoplan 批准后代写子评审记录,plan-review 作为主判决来源。
const TYPE_PRIORITY = ["plan-review"];

// clean 状态下必须为零的"未决/缺口"计数字段。informational 是非阻塞备注,不在此列。
const CLEAN_ZERO_FIELDS = ["critical", "unresolved", "critical_gaps"] as const;

/**
 * 记录是否自相矛盾:status=clean 却带可解析为正数的未决计数。读写两侧共用——
 * 写侧拒之,读侧不把这种行当 clean(坏行可能绕过写侧落到磁盘)。数字字符串("1")也算,
 * 防类型绕过:对象/数组/非数字字符串搁在计数字段里本身就是脏数据,clean 记录不该有。
 * 遇到不用等 Number() 失败了——直接判矛盾,宁可误拒也不漏掉绕过。
 * @returns 矛盾字段描述(如 "critical=1");无矛盾 → null
 */
function contradictoryCleanField(record: Record<string, unknown>): string | null {
  if (record.status !== "clean") {
    return null;
  }
  for (const f of CLEAN_ZERO_FIELDS) {
    const v = record[f];
    if (v === undefined || v === null) {
      continue;
    }
    // 非 number/string 的值(object/array/boolean)→ 脏数据,判矛盾(fail-closed)
    if (typeof v !== "number" && typeof v !== "string") {
      return `${f}=<${typeof v}>`;
    }
    const n = typeof v === "number" ? v : Number(v);
    if (Number.isNaN(n) || n > 0) {
      // NaN(不可解析的非数字字符串)或正数 → 矛盾
      return `${f}=${String(v)}`;
    }
  }
  return null;
}

/** plan-id 格式:USER-BRANCH-YYYYMMDD-HHMMSS。从 plan-dir 末段提取。 */
function extractPlanId(planDirPath: string): string {
  const trimmed = planDirPath.replace(/\/+$/, "");
  const last = trimmed.lastIndexOf("/");
  return last === -1 ? trimmed : trimmed.slice(last + 1);
}

/** journal.jsonl 文件路径:plan-dir 内,与 plan.md 同级。 */
function journalPath(planDirPath: string): string {
  const trimmed = planDirPath.replace(/\/+$/, "");
  return `${trimmed}/journal.jsonl`;
}

/** 把一条原始记录收成 Decision:宽容读取——只校验必有的信封(plan_id/type/status/ts),
 *  其余字段原样保留。追加型台账新增字段天然向后兼容,不该在落盘前被悄悄丢弃。
 *  唯二例外:findings/checklists 是嵌套结构,裸放行会让坏形状混入,故仍走结构化清洗。 */
function toDecision(raw: unknown): Decision | null {
  if (raw === null || typeof raw !== "object") {
    return null;
  }
  const d = raw as Record<string, unknown>;
  if (typeof d.plan_id !== "string" || typeof d.type !== "string"
    || typeof d.status !== "string" || typeof d.ts !== "string") {
    return null;
  }
  const { findings, checklists, ...rest } = d;
  const entry = { ...rest, plan_id: d.plan_id, type: d.type, status: d.status, ts: d.ts } as Decision;
  const cleanFindings = normalizeFindings(findings);
  if (cleanFindings.length > 0) {
    entry.findings = cleanFindings;
  } else {
    delete entry.findings;
  }
  const cleanChecklists = normalizeChecklists(checklists);
  if (cleanChecklists) {
    entry.checklists = cleanChecklists;
  } else {
    delete entry.checklists;
  }
  return entry;
}

/** 读判决文件:每行 JSON.parse;坏行/缺字段跳过 + warn,并计数。文件不存在 → 空。
 *  坏行计数往上传:一条记录消失(语法坏或缺信封)可能让旧结论顶上,门控据此判台账可信度。 */
function readDecisions(path: string): { decisions: Decision[]; malformed: number } {
  // readText 内部展开 ~ 并对缺文件返回空串;parseJsonlLines 逐行解析,坏行进 warnings。
  const { records, warnings } = parseJsonlLines(readText(path));
  let malformed = warnings.length; // JSON 语法坏的行
  const decisions: Decision[] = [];
  for (const raw of records) {
    const d = toDecision(raw);
    if (d) {
      decisions.push(d);
    } else {
      malformed += 1; // JSON 合法但缺必备信封字段(plan_id/type/status/ts)
      console.warn(`[journal] ${path}: skipped record with wrong shape (need plan_id/type/status/ts)`);
    }
  }
  return { decisions, malformed };
}

/** 某 plan-dir 的判决状态:是否审过 + 各 type 最新判决 + 优先级最高的 primarySource。 */
function scanDecisions(planDirPath: string): DecisionState | null {
  if (!planDirPath || !existsSync(expandTilde(planDirPath))) {
    return null;
  }
  const planId = extractPlanId(planDirPath);
  const path = journalPath(planDirPath);
  const { decisions: all, malformed: malformedLines } = readDecisions(path);
  // journal.jsonl 在 plan-dir 内,所有记录都属于此 plan
  if (all.length === 0) {
    return { reviewed: false, reviewState: "none", hasCleanEngReview: false, latestReviewClean: false, malformedLines, engReviewPlanHash: null, decisions: [], primarySource: null };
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
  // 一条评审是否真 clean:status=clean 且不自相矛盾(矛盾的 clean 行不算通过,纵深防御)。
  const isCleanReview = (d: Decision): boolean => d.status === "clean" && contradictoryCleanField(d) === null;
  // 按优先级挑 primarySource
  let primarySource: string | null = null;
  for (const type of TYPE_PRIORITY) {
    const d = byType.get(type);
    if (d && isCleanReview(d)) {
      primarySource = type;
      break;
    }
  }
  // 评审三态:必须有评审类记录,且每一类评审的最新一条都真 clean,才算审干净(clean)。
  // 有评审但任一类未决(含带风险放行/矛盾 clean)→ issues;一条评审记录都没有 → none。
  // reviewed 由三态派生(clean=true),保留布尔供既有消费方;下游措辞用三态区分"没审过"与"审了有未决"。
  // plan 记录(及 voices)不算评审,不让它把状态顶上去。
  const reviews = decisions.filter((d) => REVIEW_TYPES.has(d.type));
  const reviewState: ReviewState = reviews.length === 0
    ? "none"
    : reviews.every(isCleanReview) ? "clean" : "issues";
  const reviewed = reviewState === "clean";
  // eng-review 是否存在且最新一条真 clean(不靠"所有评审都 clean"间接推,直接查)。
  const eng = byType.get("eng-review");
  const hasCleanEngReview = eng !== undefined && isCleanReview(eng);
  // eng-review 审定时存的 plan 实质指纹(陈旧检测用);旧记录没存 → null,implement 退化为不检测。
  const engReviewPlanHash = typeof eng?.plan_hash === "string" ? eng.plan_hash : null;
  // review 那条(需求闭环 done-marker)是否真 clean:展示与闭环判定共用,矛盾 clean 不算闭环。
  const review = byType.get("review");
  const latestReviewClean = review !== undefined && isCleanReview(review);
  return { reviewed, reviewState, hasCleanEngReview, latestReviewClean, malformedLines, engReviewPlanHash, decisions, primarySource };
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
  // 一致性闸:clean 即"无未决"。矛盾的 clean 记录是假完成标记,拒写;读侧同样不信(纵深防御)。
  const contradiction = contradictoryCleanField(record);
  if (contradiction) {
    throw new Error(`status "clean" contradicts ${contradiction} (unresolved findings); log status "issues_found", or zero the count`);
  }
  // eng-review 必须带合法 plan_hash(planBodyHash 的 16 位十六进制):它是 implement 陈旧检测的依据,
  // 当场强制 → 新记录绝不缺 hash;读侧 null 只对历史行兼容,不让新记录靠"忘带"绕过检测。
  if (record.type === "eng-review") {
    const h = record.plan_hash;
    if (typeof h !== "string" || !/^[0-9a-f]{16}$/.test(h)) {
      throw new Error(`eng-review record requires plan_hash (16 hex chars from "plan.ts bodyhash"); got ${JSON.stringify(h)}`);
    }
  }
  const planId = extractPlanId(planDirPath);
  const path = journalPath(planDirPath);
  // 确保 plan-dir 存在
  const expandedDir = expandTilde(planDirPath);
  mkdirSync(expandedDir, { recursive: true });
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
