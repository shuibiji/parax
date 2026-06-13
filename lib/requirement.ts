// requirement.ts — 需求(requirement)这个领域对象的家:需求号 + 需求夹路径。
// 需求号 {USER}-{TYPE}-{YYYYMMDD}-{HHMMSS} 一串通杀:夹名 / supersedes 指针。
import { projectDir } from "./paths.ts";

/** 当前时刻的 YYYYMMDD-HHMMSS 字符串(全局时间规约)。 */
export function nowStamp(d: Date = new Date()): string {
  const Y = String(d.getFullYear());
  const M = String(d.getMonth() + 1).padStart(2, "0");
  const D = String(d.getDate()).padStart(2, "0");
  const h = String(d.getHours()).padStart(2, "0");
  const m = String(d.getMinutes()).padStart(2, "0");
  const s = String(d.getSeconds()).padStart(2, "0");
  return `${Y}${M}${D}-${h}${m}${s}`;
}

/** isValidStamp:形 + 历双验(13 月 32 日这类假日期拒之)。 */
function isValidStamp(s: string): boolean {
  if (!/^\d{8}-\d{6}$/.test(s)) { return false; }
  const y = parseInt(s.slice(0, 4), 10);
  const mo = parseInt(s.slice(4, 6), 10) - 1;
  const d = parseInt(s.slice(6, 8), 10);
  const hh = parseInt(s.slice(9, 11), 10);
  const mm = parseInt(s.slice(11, 13), 10);
  const ss = parseInt(s.slice(13, 15), 10);
  const dt = new Date(y, mo, d, hh, mm, ss);
  return dt.getFullYear() === y && dt.getMonth() === mo && dt.getDate() === d
    && dt.getHours() === hh && dt.getMinutes() === mm && dt.getSeconds() === ss;
}

// 保持向下兼容(旧调用点 isValidStampCopy → 统一走 isValidStamp)。
function isValidStampCopy(s: string): boolean {
  if (!/^\d{8}-\d{6}$/.test(s)) { return false; }
  const y = parseInt(s.slice(0, 4), 10);
  const m = parseInt(s.slice(4, 6), 10) - 1; // JS month 0-based
  const d = parseInt(s.slice(6, 8), 10);
  const hh = parseInt(s.slice(9, 11), 10);
  const mm = parseInt(s.slice(11, 13), 10);
  const ss = parseInt(s.slice(13, 15), 10);
  const dt = new Date(y, m, d, hh, mm, ss);
  return dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d
    && dt.getHours() === hh && dt.getMinutes() === mm && dt.getSeconds() === ss;
}

/** 需求类型闭集(plan Step 1.5 定性 → Step 6 落盘进夹名)。
 *  change 已移除(变更已有功能=refactor;差别大到不像原功能=feature)。fix 是修 Bug。 */
export const REQUIREMENT_TYPES = ["feature", "refactor", "fix"] as const;
export type RequirementType = (typeof REQUIREMENT_TYPES)[number];

// 需求号形状:USER-TYPE-BRANCH-YYYYMMDD-HHMMSS(分支名必填;单一真相)。
// TYPE = feature|refactor|fix(小写全拼);USER 槽消毒后全小写(夹名统一小写)。
const REQUIREMENT_RE = /^[a-z0-9_]+-(feature|refactor|fix)-[a-z0-9]([a-z0-9-]*[a-z0-9])?-\d{8}-\d{6}$/;

/** 是否合法需求号(夹名/CLI 参数/supersedes 指针的格式校验都走这一个真相)。 */
export function isRequirementId(s: string): boolean {
  return REQUIREMENT_RE.test(s);
}

export interface RequirementIdParts {
  user: string;     // 系统用户名(消毒后入 USER 槽)
  type: RequirementType;
  branch: string;   // 分支名(必填;小写字母数字横线)
  datetime: string; // YYYYMMDD-HHMMSS(plan Step 6 落盘那一刻,秒级防撞)
}

/**
 * USER 槽消毒:内部 `-`/空白/斜杠 → `_`,再剔除 [A-Za-z0-9_] 之外的字符。
 * 槽内无 `-`,故需求号里的 `-` 只可能是字段分隔符,按位置可解析。
 */
function sanitizeUser(value: string): string {
  const cleaned = value
    .replace(/[-/\s]+/g, "_")
    .replace(/[^A-Za-z0-9_]/g, "");
  return cleaned.length ? cleaned : "anon";
}

/**
 * 构造需求号:{USER}-{TYPE}-{BRANCH}-{YYYYMMDD}-{HHMMSS}。
 * branch 必填(想写代码就得有分支);只允许 [a-z0-9-]。
 * user 消毒为全小写(夹名统一小写)。
 * @param parts user/type/branch/datetime
 * @throws RangeError type 越界 / branch 缺或格式非法 / datetime 不符合全局时间规约
 */
export function buildRequirementId(parts: RequirementIdParts): string {
  if (!(REQUIREMENT_TYPES as readonly string[]).includes(parts.type)) {
    throw new RangeError(`buildRequirementId: illegal type "${parts.type}" (allowed: ${REQUIREMENT_TYPES.join("|")})`);
  }
  if (!parts.branch || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(parts.branch)) {
    throw new RangeError(`buildRequirementId: branch required (lowercase kebab), got "${parts.branch ?? "missing"}"`);
  }
  if (!isValidStampCopy(parts.datetime)) {
    throw new RangeError(`buildRequirementId: datetime must be a real calendar time YYYYMMDD-HHMMSS, got "${parts.datetime}"`);
  }
  const user = sanitizeUser(parts.user).toLowerCase();
  return `${user}-${parts.type}-${parts.branch}-${parts.datetime}`;
}

/** 某需求夹目录。需求号非法 → RangeError(调用方按参数错处理)。
 *  严格闭集校验而非消毒:需求号来自 CLI 参数/夹名,格式不对就该拒,静默改写会让定位指错夹。 */
export function requirementDir(slug: string, requirement: string): string {
  if (!isRequirementId(requirement)) {
    throw new RangeError(`illegal requirement id "${requirement}" (expect USER-TYPE-YYYYMMDD-HHMMSS)`);
  }
  return `${projectDir(slug)}/${requirement}`;
}

