// artifact-name.ts — 构造产物文件名。去掉 pid,统一命名: {user}-{branch}-{type}-{datetime}.{ext}。
// extension 由 type 决定:.md 或 .jsonl。槽位 sanitize 后无内部 `-`,故 `-` 只可能是字段分隔符。

/** 产物类型闭集。 */
  export const ARTIFACT_TYPES = [
  "design-docs", "case-scenarios", "implement-tasks",
  "plan-review-tasks", "tech-review-tasks",
] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

/** 按 type 映射扩展名(.md 或 .jsonl)。 */
const EXT: Record<ArtifactType, string> = {
  "design-docs": ".md",
  "case-scenarios": ".md",
  "implement-tasks": ".jsonl",
  "plan-review-tasks": ".jsonl",
  "tech-review-tasks": ".jsonl",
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
