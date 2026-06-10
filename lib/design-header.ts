// design-header.ts — YAML frontmatter 结构化头(DesignHeader)的解析/写入。
import { SECTION_SET_TRIMMED } from "./sections.ts";

// ───────────────────────────────────────────────────────────────────────
// DesignHeader + YAML frontmatter 解析
// ───────────────────────────────────────────────────────────────────────

/** 每个 SC 条目:头里存结构体,非字符串数组。 */
export interface ScEntry { id: string; desc: string; }
/** 每个 CN 条目。 */
export interface CnEntry { id: string; desc: string; }

/** YAML frontmatter 结构化头。字段名 camelCase。 */
export interface DesignHeader {
  status: string;
  type: DesignType;
  track?: Track;
  supersedes?: string;
  sourceMode?: SourceMode;
  verdicts: Record<string, string | null>;
  /** 回指:本产物属于哪个 design doc(非 design-docs 自身的文件用它关联)。 */
  design_doc?: string;
  artifacts: {
    scenarios?: string;
    "implement-tasks"?: string;
    "plan-review-tasks"?: string;
    "tech-review-tasks"?: string;
  };
  sc: ScEntry[];
  cn: CnEntry[];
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

/** 推导某文档是否走代码路径:--code 显式强制 > 头里的 track > 缺省 fail-safe 取更严的 code。
 *  @param header 已解析的设计头(可为 null)
 *  @param codeFlag CLI 是否传了 --code(显式 override) */
export function deriveCode(header: DesignHeader | null, codeFlag: boolean): boolean {
  if (codeFlag) {return true;}
  if (header?.track) {return header.track === "code";}
  return true;
}

/** status 枚举闭集(6 态,全生命周期)。 */
export const STATUS_VALUES = [
  "planning", "reviewed", "scenarios-ready", "implemented", "review-passed", "done"
] as const;

/** 提取 markdown 的 YAML frontmatter(`--- … ---`)并解析为 DesignHeader。
 *  无头 → null(gate 据此判 FAIL missing-header;header 强制,无 section 回退)。YAML 不可 parse → null(不抛)。 */
export function parseDesignHeader(text: string): DesignHeader | null {
  const lines = text.split(/\r?\n/);
  if ((lines[0] ?? "").trim() !== "---") {return null;}
  const end = lines.slice(1).findIndex((l) => l.trim() === "---");
  if (end < 0) {return null;}
  const yaml = lines.slice(1, end + 1).join("\n");

  // 轻量 YAML 解析:line-by-line kv + 缩进列表(只覆盖本 schema 结构)
  const raw: Record<string, string> = {};
  let curKey = "";
  let buf: string[] = [];
  for (const line of yaml.split("\n")) {
    const topKv = line.match(/^(\w[\w-]*):(\s.*)?$/);
    if (topKv) {
      if (curKey) { raw[curKey] = buf.join("\n"); buf = []; }
      curKey = topKv[1] ?? "";
      const val = (topKv[2] ?? "").trim();
      if (val) { raw[curKey] = val; curKey = ""; }
      continue;
    }
    if (curKey) {buf.push(line);}
  }
  if (curKey) {raw[curKey] = buf.join("\n");}

  try {
    // 轻量 map 解析: `{k: v, k2: v2}` 或 null → Record
    const parseMap = (s: string): Record<string, string | null> => {
      if (!s) {return {};}
      const inner = s.replace(/^\{\s*|\s*\}$/g, ""); // 去花括号
      if (!inner) {return {};}
      const out: Record<string, string | null> = {};
      for (const pair of inner.split(/\s*,\s*/)) {
        const m = pair.match(/^(\w[\w-]*):\s*(.+)$/);
        if (!m) {continue;}
        const v = (m[2] ?? "").trim();
        out[m[1]!] = v === "null" ? null : v;
      }
      return out;
    };
    // 缩进列表项解析:每项由 `  - key: val` 行 + 缩进续行组成
    const parseItems = (raw: string): { id: string; desc: string }[] => {
      const out: { id: string; desc: string }[] = [];
      let cur: Record<string, string> = {};
      for (const line of raw.split("\n")) {
        if (/^  - /.test(line)) {
          if (Object.keys(cur).length) {out.push({ id: "", desc: "", ...cur } as { id: string; desc: string });}
          cur = {};
          const m = line.match(/^  - (\w+):\s*(.*)/);
          if (m) {cur[m[1] ?? ""] = (m[2] ?? "").trim();}
          continue;
        }
        const m = line.match(/^\s{4}(\w+):\s*(.*)/);
        if (m) {cur[m[1] ?? ""] = (m[2] ?? "").trim();}
      }
      if (Object.keys(cur).length) {out.push({ id: "", desc: "", ...cur } as { id: string; desc: string });}
      return out;
    };

    const header = {
      status: (raw["status"] ?? "").trim(),
      type: (raw["type"] ?? "").trim() as DesignType,
      track: raw["track"]?.trim() as Track | undefined,
      supersedes: raw["supersedes"]?.trim(),
      design_doc: raw["design_doc"]?.trim(),
      sourceMode: raw["sourceMode"]?.trim() as SourceMode | undefined,
      verdicts: parseMap(raw["verdicts"] ?? ""),
      artifacts: parseMap(raw["artifacts"] ?? "") as { scenarios?: string; tasks?: string },
      sc: parseItems(raw["sc"] ?? ""),
      cn: parseItems(raw["cn"] ?? ""),
    };
    // status/type 必须属于闭集,否则视为无头(返回 null,门禁据此判 FAIL)
    if (!(STATUS_VALUES as readonly string[]).includes(header.status)) {return null;}
    if (!(DESIGN_TYPES as readonly string[]).includes(header.type)) {return null;}
    if (header.sourceMode && !(SOURCE_MODES as readonly string[]).includes(header.sourceMode)) {return null;}
    // track 可选;给了就必须在闭集内,越界视为坏头(返回 null)。
    if (header.track && !(TRACK_VALUES as readonly string[]).includes(header.track)) {return null;}
    return header;
  } catch {
    return null;
  }
}



// ───────────────────────────────────────────────────────────────────────
// YAML header 写入(各 skill 写头)
// ───────────────────────────────────────────────────────────────────────

/** header 写入:允许 top-level 更新的字段名(白名单,防 typo)。 */
const ALLOWED_HEADER_KEYS = new Set(["status", "type", "track", "supersedes", "sourceMode", "verdicts", "artifacts", "sc", "cn", "design_doc"]);

/** YAML 纯量值转义:换行先折叠为空格(轻量解析器只认单行),再按需双引号括起并转义 `"` `\`。 */
function yamlValue(v: string): string {
  const s = v.replace(/[\r\n]+/g, " "); // 折叠换行:本 schema 的轻量解析器不支持多行纯量
  if (/[#:{}]/.test(s) || /^\s|\s$/.test(s)) {
    return `"${s.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
  }
  return s;
}

/** 将 DesignHeader 序列化为 YAML frontmatter block(`---…---`)。 */
function serializeHeader(h: DesignHeader): string {
  const lines = ["---"];
  lines.push(`status: ${h.status}`);
  lines.push(`type: ${h.type}`);
  if (h.track) {lines.push(`track: ${h.track}`);}
  if (h.supersedes) {lines.push(`supersedes: ${yamlValue(h.supersedes)}`);}
  if (h.design_doc) {lines.push(`design_doc: ${yamlValue(h.design_doc)}`);}
  if (h.sourceMode) {lines.push(`sourceMode: ${h.sourceMode}`);}
  if (Object.keys(h.verdicts).length) {
    const v = Object.entries(h.verdicts).map(([k, val]) => `${k}: ${val}`).join(", ");
    lines.push(`verdicts: {${v}}`);
  } else {
    lines.push("verdicts: {}");
  }
  {
    const a: string[] = [];
    if (h.artifacts.scenarios) {a.push(`scenarios: ${yamlValue(h.artifacts.scenarios)}`);}
    if (h.artifacts["implement-tasks"]) {a.push(`implement-tasks: ${yamlValue(h.artifacts["implement-tasks"])}`);}
    if (h.artifacts["plan-review-tasks"]) {a.push(`plan-review-tasks: ${yamlValue(h.artifacts["plan-review-tasks"])}`);}
    if (h.artifacts["tech-review-tasks"]) {a.push(`tech-review-tasks: ${yamlValue(h.artifacts["tech-review-tasks"])}`);}
    if (a.length) {
      lines.push(`artifacts: {${a.join(", ")}}`);
    } else {
      lines.push("artifacts: {}");
    }
  }
  if (h.sc.length) {
    lines.push("sc:");
    for (const s of h.sc) {lines.push(`  - id: ${yamlValue(s.id)}\n    desc: ${yamlValue(s.desc)}`);}
  }
  if (h.cn.length) {
    lines.push("cn:");
    for (const c of h.cn) {lines.push(`  - id: ${yamlValue(c.id)}\n    desc: ${yamlValue(c.desc)}`);}
  }
  lines.push("---");
  return lines.join("\n");
}

/** 判断文本是否含一个闭合的 frontmatter 块(首行 `---` 且后续有闭合 `---`)。 */
function hasClosedFrontmatter(text: string): boolean {
  const lines = text.split(/\r?\n/);
  if ((lines[0] ?? "").trim() !== "---") {return false;}
  return lines.slice(1).some((l) => l.trim() === "---");
}

/** 向 markdown 文本的 YAML frontmatter 写入/更新字段。
 *  有头→更新;无头→创建。只允许 ALLOWED_HEADER_KEYS 内的字段。
 *  正文(头之后的内容)原样保留。纯函数,不碰 fs。 */
export function upsertYamlHeader(text: string, patch: Partial<Pick<DesignHeader, "status" | "type" | "track" | "supersedes" | "sourceMode" | "verdicts" | "artifacts" | "design_doc" | "sc" | "cn">>): string {
  for (const k of Object.keys(patch)) {
    if (!ALLOWED_HEADER_KEYS.has(k)) {throw new RangeError(`upsertYamlHeader: illegal key "${k}"`);}
  }
  const existing = parseDesignHeader(text);
  // 有 frontmatter 块却解析失败(非法 status/type 等):拒绝当无头重建,否则会静默丢掉 sc/cn/verdicts。
  if (!existing && hasClosedFrontmatter(text)) {
    throw new RangeError("upsertYamlHeader: frontmatter present but unparseable — refusing to rebuild and drop existing fields");
  }
  const header: DesignHeader = existing ?? {
    status: "planning", type: "feature", verdicts: {}, artifacts: {}, sc: [], cn: []
  };
  if (patch.status !== undefined) {header.status = patch.status;}
  if (patch.type !== undefined) {header.type = patch.type;}
  if (patch.track !== undefined) {header.track = patch.track;}
  if (patch.supersedes !== undefined) {header.supersedes = patch.supersedes;}
  if (patch.design_doc !== undefined) {header.design_doc = patch.design_doc;}
  if (patch.sourceMode !== undefined) {header.sourceMode = patch.sourceMode;}
  if (patch.verdicts !== undefined) {Object.assign(header.verdicts, patch.verdicts);}
  if (patch.artifacts !== undefined) {Object.assign(header.artifacts, patch.artifacts);}
  if (patch.sc !== undefined) {header.sc = patch.sc;}
  if (patch.cn !== undefined) {header.cn = patch.cn;}

  const yaml = serializeHeader(header);
  // 正文起点 = frontmatter 结束之后(不能用首个 ## 定位,否则会吞掉标题 # Design: 与元信息)。
  // 有头:取闭合 --- 之后;无头:保留整篇原文(标题/元信息/正文全留)。
  // 已知边界(codex 冷读,经判断接受):
  //  ① lines[0]==='---' 用结构判断而非语义——理论上正文首行是 markdown 横线会误判,
  //     但 design doc 契约第一行恒为 `# Design:`,实际不触发。
  //  ② split/join 把 CRLF 归一为 LF——design doc 本就 LF,无害。
  let body: string;
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() === "---") {
    const close = lines.slice(1).findIndex((l) => l.trim() === "---");
    body = close >= 0 ? lines.slice(close + 2).join("\n") : text;
  } else {
    body = text; // 无 frontmatter:整篇都是正文,一字不丢
  }
  return yaml + "\n" + body.replace(/^\n+/, "\n"); // 头与正文间留单个空行
}

