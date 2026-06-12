// requirement-id.ts — 构造需求号(= 需求夹名):{USER}-{TYPE}-{YYYYMMDD}-{HHMMSS}。
// 一串通杀:夹名 / 提交信息前缀 [需求号-Tnnn] / supersedes 指针,一字不差。
// 任务级文件不需要生成器(文件名 = 任务号 Tnnn.md,约定即名字)。
import { isValidStamp } from "./tasks.ts";

/** 需求类型闭集(plan Step 1.5 定性 → Step 6 落盘进夹名)。 */
export const REQUIREMENT_TYPES = ["FEAT", "CHANGE", "REFACTOR"] as const;
export type RequirementType = (typeof REQUIREMENT_TYPES)[number];

// 需求号形状(单一真相:构造器产出与一切校验共用这一个正则)。
const REQUIREMENT_RE = /^[A-Za-z0-9_]+-(FEAT|CHANGE|REFACTOR)-\d{8}-\d{6}$/;

/** 是否合法需求号(夹名/CLI 参数/supersedes 指针的格式校验都走这一个真相)。 */
export function isRequirementId(s: string): boolean {
  return REQUIREMENT_RE.test(s);
}

export interface RequirementIdParts {
  user: string;     // 系统用户名(消毒后入 USER 槽)
  type: RequirementType;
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
 * 构造需求号:{USER}-{TYPE}-{YYYYMMDD}-{HHMMSS}。
 * @param parts user/type/datetime
 * @throws RangeError type 越界,或 datetime 不符合全局时间规约
 */
export function buildRequirementId(parts: RequirementIdParts): string {
  if (!(REQUIREMENT_TYPES as readonly string[]).includes(parts.type)) {
    throw new RangeError(`buildRequirementId: illegal type "${parts.type}" (allowed: ${REQUIREMENT_TYPES.join("|")})`);
  }
  if (!isValidStamp(parts.datetime)) {
    // 形 + 历双验:13 月 32 日这类假日期不许铸进夹名(夹名即身份,铸错终身错)
    throw new RangeError(`buildRequirementId: datetime must be a real calendar time YYYYMMDD-HHMMSS, got "${parts.datetime}"`);
  }
  return `${sanitizeUser(parts.user)}-${parts.type}-${parts.datetime}`;
}
