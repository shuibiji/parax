// artifact-name.ts — 构造产物文件名。统一命名: {user}-{branch}-{type}-{datetime}.{ext}。
// 槽位 sanitize 后无内部 `-`,故 `-` 只可能是字段分隔符。

/** 产物类型闭集(任务/进度类数据统一进 plan-tasks.jsonl 总台账,不再有独立 jsonl 产物)。 */
export const ARTIFACT_TYPES = [
  "design-docs", "case-scenarios",
] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

/** 按 type 映射扩展名。 */
const EXT: Record<ArtifactType, string> = {
  "design-docs": ".md",
  "case-scenarios": ".md",
};

export interface ArtifactNameParts {
  user: string;
  branch: string;
  type: ArtifactType;
  datetime: string; // 基本-ISO,如 20260609-152826
}

/**
 * 单槽位 sanitize:内部 `-` → `_`,再剔除允许集 [A-Za-z0-9._] 之外的字符。
 * 这样 `-` 只可能是字段分隔符,文件名按 `-` 位置可解析。
 */
function sanitizeSlot(value: string): string {
  return value
    .replace(/[-/\s]+/g, "_")
    .replace(/[^A-Za-z0-9._]/g, "");
}

/**
 * 构造产物文件名:{user}-{branch}-{type}-{datetime}{ext}。
 * 每槽 sanitize 后无内部 `-`,定长 4 段。
 * @param parts user/branch/type/datetime;空回退到 anon/nobranch
 * @throws RangeError datetime 为空,或 type 不合法
 */
export function buildArtifactName(parts: ArtifactNameParts): string {
  if (!(ARTIFACT_TYPES as readonly string[]).includes(parts.type)) {
    throw new RangeError(`buildArtifactName: illegal type "${parts.type}" (allowed: ${ARTIFACT_TYPES.join("|")})`);
  }
  const datetime = sanitizeSlot(parts.datetime);
  if (datetime.length === 0) {
    throw new RangeError("buildArtifactName: datetime must not be empty");
  }
  const user = sanitizeSlot(parts.user) || "anon";
  const branch = sanitizeSlot(parts.branch) || "nobranch";
  const ext = EXT[parts.type];
  return `${user}-${branch}-${parts.type}-${datetime}${ext}`;
}
