// artifact-name.ts — 构造 .md 产物文件名(type-last 命名,槽位 sanitize)。
// ───────────────────────────────────────────────────────────────────────
// 文件名:人读 .md 产物 type-last,槽位 sanitize,定长,无 `--`/无 trailing `-`
// ───────────────────────────────────────────────────────────────────────

/** 合法的 .md 产物类型(type-last 命名的最后一段)。 */
export const ARTIFACT_TYPES = ["design", "scenarios", "tasks"] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

export interface ArtifactNameParts {
  datetime: string; // 基本-ISO,无内部横杠,如 20260605T001500
  pid: string;
  user: string;
  branch: string;
  type: ArtifactType;
}

/**
 * 单槽位 sanitize:内部 `-`/`/`/空白 → `_`,再剔除允许集 [A-Za-z0-9._] 之外的字符。
 * 这样 `-` 只可能是字段分隔符,文件名按 `-` 位置可解析。
 */
function sanitizeSlot(value: string): string {
  return value
    .replace(/[-/\s]+/g, "_") // 横杠 / 斜杠 / 空白 → 下划线
    .replace(/[^A-Za-z0-9._]/g, ""); // 仅保留允许集
}

/**
 * 构造人读 .md 产物文件名。type-last 命名:{datetime}-{pid}-{user}-{branch}-{type}.md。
 * 每槽 sanitize 后无内部 `-`,故结果天然无 `--`、无 trailing `-`、定长 5 段。
 * @param parts 文件名各槽位;空 user→anon、空 branch→nobranch、空 pid→nopid。
 * @returns 形如 `20260605T001500-1234-wjq-feat-design.md` 的文件名。
 * @throws RangeError datetime 为空,或 type 不是合法枚举。
 */
export function buildArtifactName(parts: ArtifactNameParts): string {
  if (!ARTIFACT_TYPES.includes(parts.type)) {
    throw new RangeError(`buildArtifactName: illegal type "${parts.type}" (allowed: ${ARTIFACT_TYPES.join("|")})`);
  }
  const datetime = sanitizeSlot(parts.datetime);
  if (datetime.length === 0) {
    throw new RangeError("buildArtifactName: datetime must not be empty");
  }
  const pid = sanitizeSlot(parts.pid) || "nopid";
  const user = sanitizeSlot(parts.user) || "anon";
  const branch = sanitizeSlot(parts.branch) || "nobranch";
  return `${datetime}-${pid}-${user}-${branch}-${parts.type}.md`;
}
