/**
 * @fileoverview 台账核心逻辑:读写 journal.jsonl + 状态判定 + 陈旧检测。
 * 被 journal-status / journal-log 共享(journal-name 只用 plan-timestamp)。
 * 不含 CLI 入口——CLI 胶水在 bin/tenet-journal-status/log/name.ts。
 */
import { existsSync, mkdirSync } from "node:fs";
import { appendJsonl, expandTilde, parseJsonlLines, readText } from "./files.ts";
import { planIdFromDir, assertAbsolutePlanDir, isPlanId } from "./project-paths.ts";

interface Finding {
  /** 稳定指纹,如 "file:line:category" */
  fingerprint: string;
  /** skipped | fixed | auto-fixed */
  action: string;
  /** 发现所在文件(去重时比对"该文件是否动过") */
  file: string;
}

/** 单个审查清单的 dispatch 小结:是否派遣、发现数、严重度拆账。并行清单审查写入,落进 review 记录备查。 */
interface ChecklistSummary {
  /** 本轮是否执行 */
  dispatched: boolean;
  /** 总发现数(含 0 代表无发现) */
  findings?: number;
  /** CRITICAL 发现数 */
  critical?: number;
  /** INFORMATIONAL 发现数 */
  informational?: number;
}

/** 评审记录:机器可读。plan_id/type/status/ts 必有;其余富字段对齐评审报告内容(可缺)。 */
interface JournalEntry {
  /** 属于哪次 plan(plan-dir 末段,即 plan-id) */
  plan_id: string;
  /** plan | plan-review | arch-review | review | autoplan-voices | outside-voice */
  type: string;
  /** clean | issues_found */
  status: string;
  /** ISO 8601 */
  ts: string;
  /** 谁触发的(如 autoplan 替子评审落盘时记 "autoplan") */
  via?: string;
  /** 未决发现数 */
  unresolved?: number;
  /** 关键缺口数(计划评审用) */
  critical_gaps?: number;
  /** 发现总数 */
  issues_found?: number;
  /** 评审时的 HEAD 短哈希(展示评审后又新增几个提交,git 层陈旧提示) */
  commit?: string;
  /** 评审审定时的 plan 实质指纹(planSubstanceHash);plan 内容陈旧检测,与 commit 正交 */
  substance_hash?: string;
  /** per-finding 处置记录(cross-review-dedup 读它) */
  findings?: Finding[];
  /** 代码评审:未决 CRITICAL 发现数 */
  critical?: number;
  /** 代码评审:INFORMATIONAL 发现数(非阻塞备注,clean 时可为正) */
  informational?: number;
  /** 代码评审:PR 质量评分 */
  quality_score?: number;
  /** 代码评审:各审查清单统计 */
  checklists?: Record<string, ChecklistSummary>;
  /** autoplan-voices:双声源 */
  source?: string;
  /** autoplan-voices:所属 review phase */
  phase?: string;
  /** autoplan-voices:双声一致的维度数 */
  consensus_confirmed?: number;
  /** autoplan-voices:双声分歧的维度数 */
  consensus_disagree?: number;
  /** 带风险放行:谁批/为什么/怎么补救(下游据此区分"放行"与"未决") */
  risk_accepted?: { by: string; reason: string; mitigations: string };
  /** 宽容读取:新增字段原样保留。plan 记录可带 discovery_ran/continues 等可选字段;无需改本接口,toEntry 的 spread 天然透传 */
  [key: string]: unknown;
}

/** 评审三态:none=一条评审记录都没有;issues=有评审但至少一类带未决;clean=有评审且每类最新都干净。
 *  确定性派生,供下游(如 scenarios)精确措辞,不必从 entries 里自己猜。 */
type ReviewState = "none" | "issues" | "clean";

/** 判决状态汇总 */
interface JournalState {
  reviewed: boolean;
  reviewState: ReviewState;
  /** latest type:"arch-review" 存在且 status:"clean" */
  hasCleanArchReview: boolean;
  /** latest type:"review" 存在且真 clean(非矛盾);需求闭环判据 */
  latestCodeReviewClean: boolean;
  /** 台账中被跳过的坏行数(JSON 语法坏 + 缺信封字段);>0 表示台账不可信 */
  malformedLines: number;
  /** 最新 arch-review 审定时存的 plan 实质指纹;implement 据此判 plan 是否被改陈旧 */
  archReviewSubstanceHash: string | null;
  entries: JournalEntry[];
  primarySource: string | null;
}

/** 合法的发现处置动作:跳过 / 已修 / 自动修。 */
const VALID_ACTIONS = new Set(["skipped", "fixed", "auto-fixed"]);

/** log 允许写入的记录类型(信封 type 字段闭集)。 */
const VALID_JOURNAL_TYPES = new Set([
  "plan",
  "plan-review",
  "arch-review",
  "review",
  "autoplan-voices",
  "outside-voice",
]);
/** name 命令允许的落盘类型(实现后评审仍独立成文件)。 */
const VALID_NAME_TYPES = new Set(["review"]);
/** 记录状态闭集:干净 / 有未决。 */
const VALID_STATUSES = new Set(["clean", "issues_found"]);
/** 评审类记录:判"计划侧审过没"。只含 plan-review/arch-review——它们决定 implement 闸门"计划是否审定"。
 *  代码评审 type:"review" 不进此集:它评的是实现产物,有未决发现时正该回头跑 implement 去消解;
 *  若混入,那条 issues_found 会把 reviewState 顶成 issues、反而堵死 implement 入口。代码评审闭环另由 latestCodeReviewClean 追踪。
 *  plan/outside-voice/autoplan-voices 是过程记录,同样不算评审结论。 */
const REVIEW_TYPES = new Set(["plan-review", "arch-review"]);
/** primarySource 优先级:autoplan 批准后代写子评审记录,plan-review 作为主判决来源。 */
const TYPE_PRIORITY = ["plan-review"];
/** clean 状态下必须为零的"未决/缺口"计数字段。informational 是非阻塞备注,不在此列。 */
const CLEAN_ZERO_FIELDS = ["critical", "unresolved", "critical_gaps"] as const;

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
    if (
      typeof f.fingerprint === "string" &&
      typeof f.file === "string" &&
      typeof f.action === "string" &&
      VALID_ACTIONS.has(f.action)
    ) {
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
    if (typeof s.findings === "number") {
      entry.findings = s.findings;
    }
    if (typeof s.critical === "number") {
      entry.critical = s.critical;
    }
    if (typeof s.informational === "number") {
      entry.informational = s.informational;
    }
    out[key] = entry;
    hasValid = true;
  }
  return hasValid ? out : undefined;
}

/**
 * 记录是否自相矛盾:status=clean 却带可解析为正数的未决计数。读写两侧共用——
 * 写侧拒之,读侧不把这种行当 clean(坏行可能绕过写侧落到磁盘)。数字字符串("1")也算,
 * 防类型绕过:对象/数组/非数字字符串搁在计数字段里本身就是脏数据,clean 记录不该有。
 * 遇到不用等 Number() 失败了——直接判矛盾,宁可误拒也不漏掉绕过。
 * @returns 矛盾字段描述(如 "critical=1");无矛盾 → null
 */
function isSelfContradictory(record: Record<string, unknown>): string | null {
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

/** journal.jsonl 文件路径:plan-dir 内,与 plan.md 同级。 */
function journalPath(planDirPath: string): string {
  const trimmed = planDirPath.replace(/\/+$/, "");
  return `${trimmed}/journal.jsonl`;
}

/** 把一条原始记录收成 JournalEntry:宽容读取——只校验必有的信封(plan_id/type/status/ts),
 *  其余字段原样保留。追加型台账新增字段天然向后兼容,不该在落盘前被悄悄丢弃。
 *  唯二例外:findings/checklists 是嵌套结构,裸放行会让坏形状混入,故仍走结构化清洗。 */
function toEntry(raw: unknown): JournalEntry | null {
  if (raw === null || typeof raw !== "object") {
    return null;
  }
  const d = raw as Record<string, unknown>;
  if (
    typeof d.plan_id !== "string" ||
    typeof d.type !== "string" ||
    typeof d.status !== "string" ||
    typeof d.ts !== "string"
  ) {
    return null;
  }
  const { findings, checklists, ...rest } = d;
  const entry = {
    ...rest,
    plan_id: d.plan_id,
    type: d.type,
    status: d.status,
    ts: d.ts,
  } as JournalEntry;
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
function readJournal(path: string): { entries: JournalEntry[]; malformed: number } {
  // readText 内部展开 ~ 并对缺文件返回空串;parseJsonlLines 逐行解析,坏行进 warnings。
  const { records, warnings } = parseJsonlLines(readText(path));
  // JSON 语法坏的行
  let malformed = warnings.length;
  const entries: JournalEntry[] = [];
  for (const raw of records) {
    const d = toEntry(raw);
    if (d) {
      entries.push(d);
    } else {
      // JSON 合法但缺必备信封字段(plan_id/type/status/ts)
      malformed += 1;
      console.warn(
        `[journal] ${path}: skipped record with wrong shape (need plan_id/type/status/ts)`,
      );
    }
  }
  return { entries, malformed };
}

/** 某 plan-dir 的判决状态:是否审过 + 各 type 最新判决 + 优先级最高的 primarySource。
 *  与 logEntry 对等:写侧校验 plan-dir 绝对 + plan-id 合法,读侧也应该校验,否则打错字/漏前缀
 *  会在错位置读到假数据(exit 0)而非 fail-loud。 */
export function scanJournal(planDirPath: string): JournalState | null {
  // 路径防呆:拒绝空/相对路径(与 logEntry 对等),防静默读到错误位置的台账
  assertAbsolutePlanDir(planDirPath);
  if (!existsSync(expandTilde(planDirPath))) {
    return null;
  }
  const planId = planIdFromDir(planDirPath);
  if (!isPlanId(planId)) {
    // plan-dir 末段不合法 → 不是计划夹,拒读(与写侧 isPlanId 闸对等)
    return null;
  }
  const path = journalPath(planDirPath);
  const { entries: rawAll, malformed: malformedLines } = readJournal(path);
  // 台账完整性闸:有坏行 → 记录不可信(坏行被跳过可能导致旧 clean 顶掉新 blocker)。
  // 下游(implement gate)强制读 malformedLines 并先判——这里把数据原样上交,不加额外标记;
  // implement/scenarios 的 SKILL.md 已写死"malformedLines>0 → BLOCK",此处不做重复闸。
  // 但需要剔除 plan_id 不匹配的行(防跨计划污染:某条记录错放进别的计划夹)。
  const all = rawAll.filter((d) => d.plan_id === planId);
  if (all.length === 0) {
    return {
      reviewed: false,
      reviewState: "none",
      hasCleanArchReview: false,
      latestCodeReviewClean: false,
      malformedLines,
      archReviewSubstanceHash: null,
      entries: [],
      primarySource: null,
    };
  }
  // 每个 type 取 ts 最新的那条
  const byType = new Map<string, JournalEntry>();
  for (const d of all) {
    const prev = byType.get(d.type);
    if (!prev || d.ts > prev.ts) {
      byType.set(d.type, d);
    }
  }
  const entries = [...byType.values()];
  // 一条评审是否真 clean:status=clean 且不自相矛盾(矛盾的 clean 行不算通过,纵深防御)。
  const isCleanReview = (d: JournalEntry): boolean =>
    d.status === "clean" && isSelfContradictory(d) === null;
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
  const reviews = entries.filter((d) => REVIEW_TYPES.has(d.type));
  const reviewState: ReviewState =
    reviews.length === 0 ? "none" : reviews.every(isCleanReview) ? "clean" : "issues";
  const reviewed = reviewState === "clean";
  // arch-review 是否存在且最新一条真 clean(不靠"所有评审都 clean"间接推,直接查)。
  const arch = byType.get("arch-review");
  const hasCleanArchReview = arch !== undefined && isCleanReview(arch);
  // arch-review 审定时存的 plan 实质指纹(陈旧检测用);旧记录没存 → null,implement 退化为不检测。
  const archReviewSubstanceHash =
    typeof arch?.substance_hash === "string" ? arch.substance_hash : null;
  // review 那条(需求闭环 done-marker)是否真 clean:展示与闭环判定共用,矛盾 clean 不算闭环。
  const review = byType.get("review");
  const latestCodeReviewClean = review !== undefined && isCleanReview(review);
  return {
    reviewed,
    reviewState,
    hasCleanArchReview,
    latestCodeReviewClean,
    malformedLines,
    archReviewSubstanceHash,
    entries,
    primarySource,
  };
}

/** 追加一条判决。校验 plan-dir 绝对、type/status 合法;自动注入 plan_id 和 ts。 */
export function logEntry(planDirPath: string, record: Record<string, unknown>): void {
  assertAbsolutePlanDir(planDirPath);
  if (typeof record.type !== "string" || !VALID_JOURNAL_TYPES.has(record.type)) {
    throw new Error(
      `illegal type "${String(record.type)}" (allowed for log: ${[...VALID_JOURNAL_TYPES].join("|")}; autoplan logs child reviews via="autoplan")`,
    );
  }
  if (typeof record.status !== "string" || !VALID_STATUSES.has(record.status)) {
    throw new Error(
      `illegal status "${String(record.status)}" (allowed: ${[...VALID_STATUSES].join("|")})`,
    );
  }
  // 一致性闸:clean 即"无未决"。矛盾的 clean 记录是假完成标记,拒写;读侧同样不信(纵深防御)。
  const contradiction = isSelfContradictory(record);
  if (contradiction) {
    throw new Error(
      `status "clean" contradicts ${contradiction} (unresolved findings); log status "issues_found", or zero the count`,
    );
  }
  // arch-review 必须带合法 substance_hash(planSubstanceHash 的 16 位十六进制):它是 implement 陈旧检测的依据,
  // 当场强制 → 新记录绝不缺 hash;读侧 null 只对历史行兼容,不让新记录靠"忘带"绕过检测。
  if (record.type === "arch-review") {
    const h = record.substance_hash;
    if (typeof h !== "string" || !/^[0-9a-f]{16}$/.test(h)) {
      throw new Error(
        `arch-review record requires substance_hash (16 hex chars from "plan-hash.ts"); got ${JSON.stringify(h)}`,
      );
    }
  }
  const planId = planIdFromDir(planDirPath);
  if (!isPlanId(planId)) {
    throw new Error(
      `journal: plan-dir last segment "${planId}" is not a valid plan-id (USER-BRANCH-YYYYMMDD-HHMMSS) — refusing to write a stray ledger`,
    );
  }
  const path = journalPath(planDirPath);
  // 确保 plan-dir 存在
  const expandedDir = expandTilde(planDirPath);
  mkdirSync(expandedDir, { recursive: true });
  // ts 由这里盖戳;plan_id 自动注入
  const entry = toEntry({ ...record, plan_id: planId, ts: new Date().toISOString() });
  if (!entry) {
    throw new Error("internal: validated record failed to normalize");
  }
  appendJsonl(path, entry);
}

