// contracts.ts — 跨阶段契约单源。gate / traceability / case / review 都从这里 import,
// 不在别处散落契约字面量。全部纯函数 / 常量,无 fs、无 shell。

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

// ───────────────────────────────────────────────────────────────────────
// SC/CN 解析:唯一锚定正则(前界非字母数字 + 后界非数字 → SC-1 不吃进 SC-10)
// ───────────────────────────────────────────────────────────────────────

/** 唯一的 SC/CN 引用正则。case、review、覆盖统计都用它,不另写匹配器。
 *  两侧边界都挡字母/数字/下划线:SC-1 不吃进 SC-10、也不误匹配 SC-1abc / x_SC-1。 */
export const REF_REGEX = /(?<![A-Za-z0-9_])(SC|CN)-\d+(?![A-Za-z0-9_])/g;

/** 解析文本中的 SC/CN 引用,按首次出现顺序去重返回(如 ["SC-1","CN-1"])。 */
export function parseRefs(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of text.matchAll(REF_REGEX)) {
    const id = m[0];
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

// ───────────────────────────────────────────────────────────────────────
// 覆盖:只认 Traces 表行(不认散文),用上面同一正则
// ───────────────────────────────────────────────────────────────────────

/** 判定一行是否 Traces 表行(形如 `| Traces | SC-1 | CN-1 |`)。 */
function isTracesRow(line: string): boolean {
  return /\|\s*Traces\s*\|/.test(line);
}

/**
 * 覆盖统计:只从场景的 Traces 表行收集引用,判定每个声明 id 是否被覆盖。散文里的提及不计。
 * @param declaredIds 设计文档声明的 SC/CN id 集
 * @param scenariosText 场景文件全文
 * @returns covered/uncovered 两个 id 列表
 */
export function tracesCoverage(
  declaredIds: string[],
  scenariosText: string,
): { covered: string[]; uncovered: string[] } {
  const refs = new Set<string>();
  for (const line of scenariosText.split("\n")) {
    if (isTracesRow(line)) {
      for (const id of parseRefs(line)) {refs.add(id);}
    }
  }
  const covered: string[] = [];
  const uncovered: string[] = [];
  for (const id of declaredIds) {(refs.has(id) ? covered : uncovered).push(id);}
  return { covered, uncovered };
}

// ───────────────────────────────────────────────────────────────────────
// 段落抽取:通用 helper(供 sf-coverage 抽 SC/CN 段正文)
// ───────────────────────────────────────────────────────────────────────

/**
 * 抽取某个 `## ` 段的正文(从该段标题到下一个 `## ` 标题之间)。
 * @param text 整篇 markdown
 * @param header 段标题整行,如 "## Success Criteria"
 * @returns 段正文;段不存在 → 空串
 */
export function extractSection(text: string, header: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === header);
  if (start === -1) {return "";}
  const body: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i]!)) {break;}
    body.push(lines[i]!);
  }
  return body.join("\n");
}

// ───────────────────────────────────────────────────────────────────────
// JSONL:坏行跳过 + warn(纯解析;缺文件→[] 由 store.ts 包一层)
// ───────────────────────────────────────────────────────────────────────

/**
 * 解析 JSONL 文本:逐行 JSON.parse;坏行跳过并记一条带行号的 warning(不静默、不抛)。空白行忽略。
 * (文件缺失 → 空集 的规则在 store.ts,因为那需要 fs。)
 * @param content JSONL 文本(可空)
 * @returns records = 解析成功的对象;warnings = 坏行说明
 */
export function parseJsonlLines(content: string): { records: unknown[]; warnings: string[] } {
  const records: unknown[] = [];
  const warnings: string[] = [];
  if (content.length === 0) {return { records, warnings };}
  const lines = content.split("\n");
  lines.forEach((line, idx) => {
    if (line.trim().length === 0) {return;} // 空白行忽略
    try {
      records.push(JSON.parse(line));
    } catch (e) {
      warnings.push(`line ${idx + 1}: malformed JSON, skipped (${(e as Error).message})`);
    }
  });
  return { records, warnings };
}

// ───────────────────────────────────────────────────────────────────────
// 门禁结局:恰好 PASS/FAIL(枚举无第三值);GENERATE/不适用 不在此
// ───────────────────────────────────────────────────────────────────────

export const GATE_VERDICTS = ["PASS", "FAIL"] as const;
export type GateVerdict = (typeof GATE_VERDICTS)[number];

// ───────────────────────────────────────────────────────────────────────
// 段名集
// ───────────────────────────────────────────────────────────────────────

/** 设计文档全部合法段名(含 Decision Audit Trail)。 */
export const SECTION_SET: ReadonlySet<string> = new Set([
  "## Problem & Direction",
  "## Premises",
  "## Evidence Trail",
  "## Approaches Considered",
  "## Success Criteria",
  "## Constraints",
  "## Dependencies",
  "## Open Questions",
  "## Approach Assessment",
  "## Technical Assessment",
  "## Test Plan",
  "## Reviewer Concerns",
  "## Decision Audit Trail",
  "## Scenarios",
  "## Implementation Notes",
  "## Code Review",
  "## Retrospective",
]);

/** 判定某个 `## ` 段标题是否作为整行出现在文本中。 */
export function hasSection(text: string, header: string): boolean {
  const escaped = header.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}\\s*$`, "m").test(text);
}

/** `## ` 段标题 → 小写-连字符标识符(与 FailReason 同形,如 "## Approach Assessment"→"approach-assessment")。 */
export function sectionId(header: string): string {
  return header
    .replace(/^#+\s*/, "")            // 去 "## "
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")      // 非字母数字串 → 单连字符
    .replace(/^-+|-+$/g, "");          // 去首尾连字符
}

/** 文本中出现的全部合法段(SECTION_SET 顺序),以小写-连字符 id 返回。 */
export function presentSections(text: string): string[] {
  const out: string[] = [];
  for (const header of SECTION_SET_TRIMMED) {
    if (hasSection(text, header)) {out.push(sectionId(header));}
  }
  return out;
}

// ───────────────────────────────────────────────────────────────────────
// tasks:phase 值集 + 按 id 去重(后者胜)
// ───────────────────────────────────────────────────────────────────────

export const TASK_PHASES = ["tech-review", "autoplan", "review-fix"] as const;

export interface TaskRecord {
  id: string;
  [k: string]: unknown;
}

/** 按 task `id` 去重,保留后出现(更新)的记录。 */
export function dedupTasks<T extends TaskRecord>(records: T[]): T[] {
  const byId = new Map<string, T>();
  for (const r of records) {byId.set(r.id, r);} // 后写覆盖
  return [...byId.values()];
}

// ───────────────────────────────────────────────────────────────────────
// 门禁 FAIL → 统一提示映射(不各 skill 手写)
// ───────────────────────────────────────────────────────────────────────

export type FailReason = "design-doc" | "missing-header" | "approach-assessment" | "scenarios" | "implementation-notes" | "code-review";

/** 缺失的前置产物 → 应先运行的 skill 提示。 */
export function failPrompt(reason: FailReason): string {
  switch (reason) {
    case "design-doc":
      return "无设计文档,请先 /plan";
    case "missing-header":
      return "设计文档缺 YAML 头(status/verdicts/artifacts),门禁无法判定。请用 /plan 重新生成,或对旧文档补头:sf-header-set status <doc> <status>";
    case "approach-assessment":
      return "设计文档未审,请先 /autoplan";
    case "scenarios":
      return "缺场景,请先 /autoplan(其 PHASE3 派发 case-review 产场景)";
    case "implementation-notes":
      return "缺 Implementation Notes,请先 /implement";
    case "code-review":
      return "缺 Code Review,请先 /review";
  }
}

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
  verdicts: Record<string, string | null>;
  artifacts: { scenarios?: string; tasks?: string };
  sc: ScEntry[];
  cn: CnEntry[];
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
      verdicts: parseMap(raw["verdicts"] ?? ""),
      artifacts: parseMap(raw["artifacts"] ?? "") as { scenarios?: string; tasks?: string },
      sc: parseItems(raw["sc"] ?? ""),
      cn: parseItems(raw["cn"] ?? ""),
    };
    // status 必须属于闭集,否则视为无头(返回 null,门禁据此判 FAIL)
    if (!(STATUS_VALUES as readonly string[]).includes(header.status)) {return null;}
    return header;
  } catch {
    return null;
  }
}

/** 从 SECTION_SET 移除 Premises + Evidence Trail(构建新 Set,ReadonlySet 不可变)。 */
export const SECTION_SET_TRIMMED: ReadonlySet<string> = new Set(
  [...SECTION_SET].filter((s) => s !== "## Premises" && s !== "## Evidence Trail")
);

// ───────────────────────────────────────────────────────────────────────
// YAML header 写入(各 skill 写头)
// ───────────────────────────────────────────────────────────────────────

/** header 写入:允许 top-level 更新的字段名(白名单,防 typo)。 */
const ALLOWED_HEADER_KEYS = new Set(["status", "verdicts", "artifacts", "sc", "cn"]);

/** 将 DesignHeader 序列化为 YAML frontmatter block(`---…---`)。 */
function serializeHeader(h: DesignHeader): string {
  const lines = ["---"];
  lines.push(`status: ${h.status}`);
  if (Object.keys(h.verdicts).length) {
    const v = Object.entries(h.verdicts).map(([k, val]) => `${k}: ${val}`).join(", ");
    lines.push(`verdicts: {${v}}`);
  } else {
    lines.push("verdicts: {}");
  }
  if (h.artifacts.scenarios || h.artifacts.tasks) {
    const a: string[] = [];
    if (h.artifacts.scenarios) {a.push(`scenarios: ${h.artifacts.scenarios}`);}
    if (h.artifacts.tasks) {a.push(`tasks: ${h.artifacts.tasks}`);}
    lines.push(`artifacts: {${a.join(", ")}}`);
  } else {
    lines.push("artifacts: {}");
  }
  if (h.sc.length) {
    lines.push("sc:");
    for (const s of h.sc) {lines.push(`  - id: ${s.id}\n    desc: ${s.desc}`);}
  }
  if (h.cn.length) {
    lines.push("cn:");
    for (const c of h.cn) {lines.push(`  - id: ${c.id}\n    desc: ${c.desc}`);}
  }
  lines.push("---");
  return lines.join("\n");
}

/** 向 markdown 文本的 YAML frontmatter 写入/更新字段。
 *  有头→更新;无头→创建。只允许 ALLOWED_HEADER_KEYS 内的字段。
 *  正文(头之后的内容)原样保留。纯函数,不碰 fs。 */
export function upsertYamlHeader(text: string, patch: Partial<Pick<DesignHeader, "status" | "verdicts" | "artifacts">>): string {
  for (const k of Object.keys(patch)) {
    if (!ALLOWED_HEADER_KEYS.has(k)) {throw new RangeError(`upsertYamlHeader: illegal key "${k}"`);}
  }
  const existing = parseDesignHeader(text);
  const header: DesignHeader = existing ?? {
    status: "planning", verdicts: {}, artifacts: {}, sc: [], cn: []
  };
  if (patch.status !== undefined) {header.status = patch.status;}
  if (patch.verdicts !== undefined) {Object.assign(header.verdicts, patch.verdicts);}
  if (patch.artifacts !== undefined) {Object.assign(header.artifacts, patch.artifacts);}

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
