/**
 * @fileoverview 需求状态登记簿的纯逻辑:状态枚举 + append-only 取最新 + 从产物推导状态。
 * manifest.jsonl 项目级(每项目一份),每行一条状态记录,只追加不改旧行;同 id 取 ts 最新一条为当前态。
 * 登记簿是加速缓存,真相仍是需求夹——deriveStatus 能从夹里产物重算,故随时可 reindex 重建。
 * status 取值即 skill 阶段名(做完哪步记哪步),加两个终态;重评审 = 追加一条更早阶段(退回)。
 */
import { readJsonl, appendJsonl, expandTilde } from "./store.ts";
import { manifestPath, projectDir } from "./paths.ts";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { nowStamp } from "./requirement.ts";

/** 需求夹名规约:USER-TYPE-BRANCH-YYYYMMDD-HHMMSS。捕获 type/branch 供拆解。 */
const REQ_DIR = /^([a-z0-9_]+)-(feature|refactor|fix)-([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)-(\d{8}-\d{6})$/;

// 状态值 = skill 阶段名(活跃,列表显示) + 终态(完结,列表隐藏)。
// implement 无独立产物,deriveStatus 推不出(降级到 scenarios,靠 implement 的 git 进度检测兜底);
// review 通过才落 review-*.md,故能推出 done。
export const ACTIVE_STATUSES = [
  "plan", "plan-review", "eng-review", "autoplan", "scenarios", "implement", "review",
] as const;
export const TERMINAL_STATUSES = ["done", "superseded", "dropped"] as const;
export type ReqStatus = (typeof ACTIVE_STATUSES)[number] | (typeof TERMINAL_STATUSES)[number];

/**
 * 登记簿一行:某需求某时刻的全部展示信息 + 状态。
 * 存 type/branch/title 是有意冗余 —— list 据此一次读全,不必回头扫每个需求夹的 plan.md;
 * 这三者来自冻结的 plan.md(永不改),冗余不会过期。
 */
export interface ManifestEntry {
  id: string;                      // 需求号(= 需求文件夹名,一对一)
  type: string;                    // feature | refactor | fix(从 id 拆,冗余存省得每次拆)
  branch: string;                  // 分支(从 id 拆)
  title: string | null;           // plan.md 首行标题(冻结,不变;null = 还没 plan.md)
  status: ReqStatus;               // 走到哪步(skill 阶段名 / 终态)
  supersededBy: string | null;     // 被哪个新需求顶替;未被顶替 = null
  ts: string;                      // 这条记录的时间戳 YYYYMMDD-HHMMSS
}

/** 字段齐全才算有效记录(挡坏行)。 */
function isWellFormed(r: unknown): r is ManifestEntry {
  if (typeof r !== "object" || r === null) {
    return false;
  }
  const x = r as Record<string, unknown>;
  return typeof x["id"] === "string" && typeof x["status"] === "string" && typeof x["ts"] === "string";
}

/** 读登记簿:坏行跳过,同 id 取 ts 最新一条 → id→当前态 的 Map。文件缺 → 空 Map。 */
export function loadManifest(slug: string): Map<string, ManifestEntry> {
  const byId = new Map<string, ManifestEntry>();
  for (const raw of readJsonl(manifestPath(slug))) {
    if (!isWellFormed(raw)) {
      continue;
    }
    const prev = byId.get(raw.id);
    if (!prev || raw.ts >= prev.ts) {
      byId.set(raw.id, raw);
    }
  }
  return byId;
}

/** 追加一条状态记录(只增)。重评审 = 追加一条更早阶段,取最新即反映"退回"。 */
export function appendManifest(slug: string, entry: ManifestEntry): void {
  appendJsonl(manifestPath(slug), entry);
}

/**
 * 据需求号构造一条完整登记:拆 type/branch、读 plan.md 标题、盖当前时间戳。
 * set 用 —— 每条记录都补全展示字段,list 才能纯读登记簿不回扫 plan.md。
 */
export function buildEntry(slug: string, req: string, status: ReqStatus, supersededBy: string | null): ManifestEntry {
  const m = req.match(REQ_DIR);
  const planPath = `${projectDir(slug)}/${req}/plan.md`;
  return {
    id: req,
    type: m ? m[2]! : "",
    branch: m ? m[3]! : "",
    title: readTitle(planPath),
    status,
    supersededBy,
    ts: nowStamp(),
  };
}

/** 过滤登记条目(纯逻辑):默认隐藏完结的(superseded/dropped/被顶替);query 按 id/title/branch 模糊匹配;按 id 倒序。 */
export function filterEntries(entries: ManifestEntry[], query?: string, includeClosed = false): ManifestEntry[] {
  const q = query?.toLowerCase().trim();
  let out = includeClosed ? entries : entries.filter((e) => !isClosed(e));
  if (q) {
    out = out.filter((e) =>
      e.id.toLowerCase().includes(q) || (e.title?.toLowerCase().includes(q) ?? false) || e.branch.toLowerCase().includes(q),
    );
  }
  return out.sort((a, b) => b.id.localeCompare(a.id));
}

/** 某状态是否"完结"(列表默认隐藏:终态,或被顶替)。 */
export function isClosed(entry: ManifestEntry): boolean {
  return entry.status === "superseded" || entry.status === "dropped" || entry.supersededBy !== null;
}

/**
 * 从需求夹的产物推导当前状态(reindex 用 —— 登记簿坏了能据此重建)。
 * 只推导得出"现在活着的阶段"(plan→scenarios);implement/review 的产物未定,暂不推。
 * @param reqDir 需求夹绝对路径
 */
export function deriveStatus(reqDir: string): ReqStatus {
  const dir = expandTilde(reqDir);
  const files = existsSync(dir) ? readdirSync(dir) : [];
  // 由后往前:有越靠后阶段的产物,状态越靠后。
  // review 产物只在通过(APPROVE)时落盘,故它在场即需求已完结 → done(终态,列表隐藏)。
  if (files.some((f) => f.startsWith("review-"))) {
    return "done";
  }
  if (files.includes("scenarios.md")) {
    return "scenarios";
  }
  if (files.some((f) => f.startsWith("autoplan-"))) {
    return "autoplan";
  }
  if (files.some((f) => f.startsWith("eng-review-"))) {
    return "eng-review";
  }
  if (files.some((f) => f.startsWith("plan-review-"))) {
    return "plan-review";
  }
  return "plan"; // 有 plan.md(夹存在即至少到 plan)
}

/** 从 plan.md 取首行标题(`# ` 后的文字)。读不到 → null。 */
function readTitle(planPath: string): string | null {
  try {
    const m = readFileSync(expandTilde(planPath), "utf8").match(/^# (.+)$/m);
    return m ? m[1]!.trim() : null;
  } catch {
    return null;
  }
}

/**
 * 扫项目下所有需求夹 → 按产物推导状态 + 拆 type/branch + 读 title,生成登记簿全量条目。
 * reindex(重写登记簿)与 list(登记簿缺失时兜底)共用 —— 登记簿是缓存,真相是这里扫出来的。
 */
export function scanRequirements(slug: string): ManifestEntry[] {
  const proj = expandTilde(projectDir(slug));
  if (!existsSync(proj)) {
    return [];
  }
  const ts = nowStamp();
  const out: ManifestEntry[] = [];
  for (const d of readdirSync(proj, { withFileTypes: true })) {
    const m = d.isDirectory() ? d.name.match(REQ_DIR) : null;
    if (!m) {
      continue;
    }
    out.push({
      id: d.name,
      type: m[2]!,
      branch: m[3]!,
      title: existsSync(`${proj}/${d.name}/plan.md`) ? readTitle(`${proj}/${d.name}/plan.md`) : null,
      status: deriveStatus(`${proj}/${d.name}`),
      supersededBy: null,
      ts,
    });
  }
  return out;
}
