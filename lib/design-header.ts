// design-header.ts — design doc 冻结头(YAML frontmatter)的解析。
// 头由 plan 生成文档时一次性写入文本,此后整篇文档(含头)只读 —— 仓库里不存在改头工具,
// 这是"design doc 冻结"的物理保证。头只承载 plan 时点的元信息,不承载任何流程状态;
// 进度/产物指针/工作轨道的运行期单一事实源是 plan-tasks.jsonl 总台账。

/** 冻结头:全部字段在 plan 落盘时定死。 */
export interface DesignHeader {
  type: DesignType;
  /** 工作轨道(plan 时点由 sf-code-detect 推导的快照;运行期判据读台账行的 track)。 */
  track?: Track;
  /** 本文档取代的旧 design doc(需求中途变更时新建文档,创建时即知取代谁)。 */
  supersedes?: string;
  sourceMode?: SourceMode;
}

/** design doc 类型闭集:新功能、行为变更、保行为重构。 */
export const DESIGN_TYPES = ["feature", "change", "refactor"] as const;
export type DesignType = typeof DESIGN_TYPES[number];

/** 需求来源闭集:计划内设计或现有代码审计触发。 */
export const SOURCE_MODES = ["planned", "legacy"] as const;
export type SourceMode = typeof SOURCE_MODES[number];

/** 工作轨道闭集:代码型(测试可追溯)或非代码型(论文/文档,LLM 判)。可选,缺省按 code 处理。 */
export const TRACK_VALUES = ["code", "non-code"] as const;
export type Track = typeof TRACK_VALUES[number];

/** 提取 markdown 的 YAML frontmatter(`--- … ---`)并解析为冻结头。
 *  无头/不闭合 → null;type 缺失或越界 → null(必填);track/sourceMode 给了但越界 → null。
 *  未知键(如历史文档里的 status)直接忽略,不视为坏头。 */
export function parseDesignHeader(text: string): DesignHeader | null {
  const lines = text.split(/\r?\n/);
  if ((lines[0] ?? "").trim() !== "---") { return null; }
  const end = lines.slice(1).findIndex((l) => l.trim() === "---");
  if (end < 0) { return null; }

  // 轻量解析:只认顶层 `key: value` 单行纯量;本 schema 无嵌套结构
  const raw: Record<string, string> = {};
  for (const line of lines.slice(1, end + 1)) {
    const kv = line.match(/^(\w[\w-]*):\s*(.*)$/);
    if (kv) { raw[kv[1]!] = (kv[2] ?? "").trim(); }
  }

  const type = (raw["type"] ?? "") as DesignType;
  if (!(DESIGN_TYPES as readonly string[]).includes(type)) { return null; }
  const track = raw["track"] as Track | undefined;
  if (track && !(TRACK_VALUES as readonly string[]).includes(track)) { return null; }
  const sourceMode = raw["sourceMode"] as SourceMode | undefined;
  if (sourceMode && !(SOURCE_MODES as readonly string[]).includes(sourceMode)) { return null; }

  const header: DesignHeader = { type };
  if (track) { header.track = track; }
  if (raw["supersedes"]) { header.supersedes = raw["supersedes"]; }
  if (sourceMode) { header.sourceMode = sourceMode; }
  return header;
}
