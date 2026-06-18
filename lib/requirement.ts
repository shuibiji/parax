/**
 * @fileoverview 需求(requirement)这个领域对象的家:需求号 + 需求夹路径。
 * 需求号 {USER}-{TYPE}-{BRANCH}-{YYYYMMDD}-{HHMMSS} 一串通杀:夹名 / supersedes 指针。
 */
import { projectDir } from "./paths.ts";
import { isValidTimestamp } from "./timestamp.ts";

/** 需求类型闭集(plan 定性 → 落盘进夹名)。
 *  不设 change:变更已有功能归 refactor,差别大到不像原功能归 feature,修 Bug 归 fix。 */
export const REQUIREMENT_TYPES = ["feature", "refactor", "fix"] as const;
export type RequirementType = (typeof REQUIREMENT_TYPES)[number];

// 需求号形状:USER-TYPE-BRANCH-YYYYMMDD-HHMMSS(分支名必填;单一真相)。
// TYPE = feature|refactor|fix(小写全拼);USER 槽消毒后全小写(夹名统一小写)。
const REQUIREMENT_RE = /^[a-z0-9_]+-(feature|refactor|fix)-[a-z0-9]([a-z0-9-]*[a-z0-9])?-\d{8}-\d{6}$/;

/** 是否合法需求号(夹名/CLI 参数/supersedes 指针的格式校验都走这一个真相)。 */
export function isRequirementId(s: string): boolean {
  return REQUIREMENT_RE.test(s);
}

/**
 * 从一组夹名里取"当前需求" = datetime 最新的那个合法需求号;无合法项 → null。
 * 末 15 位是 YYYYMMDD-HHMMSS(定宽),字典序即时间序,故按夹名尾段排序即可。
 * 无状态:不关心需求走到哪一步——阶段由各 skill 看产物/git 自判,这里只回答"哪个最新"。
 */
export function getLatestRequirementId(names: string[]): string | null {
  const valid = names
    .filter(isRequirementId)
    .sort((a, b) => a.slice(-15).localeCompare(b.slice(-15)));
  return valid.length ? valid[valid.length - 1]! : null;
}

export interface RequirementIdParts {
  user: string;     // 系统用户名(消毒后入 USER 槽)
  type: RequirementType;
  branch: string;   // 分支名(必填;小写字母数字横线)
  datetime: string; // YYYYMMDD-HHMMSS(plan 落盘那一刻,秒级防撞)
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
  if (!isValidTimestamp(parts.datetime)) {
    throw new RangeError(`buildRequirementId: datetime must be a real calendar time YYYYMMDD-HHMMSS, got "${parts.datetime}"`);
  }
  const user = sanitizeUser(parts.user).toLowerCase();
  return `${user}-${parts.type}-${parts.branch}-${parts.datetime}`;
}

/** 某需求夹目录。需求号非法 → RangeError(调用方按参数错处理)。
 *  严格闭集校验而非消毒:需求号来自 CLI 参数/夹名,格式不对就该拒,静默改写会让定位指错夹。 */
export function requirementDir(slug: string, requirement: string): string {
  if (!isRequirementId(requirement)) {
    throw new RangeError(`illegal requirement id "${requirement}" (expect USER-TYPE-BRANCH-YYYYMMDD-HHMMSS)`);
  }
  return `${projectDir(slug)}/${requirement}`;
}

