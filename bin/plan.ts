/**
 * @fileoverview plan skill 的入口:搞 plan.md + 需求夹的全部操作(多命令分发)。
 * 用法: bun plan.ts <cmd> ...
 *   questions <feature|refactor|fix>                  → 打印该 type 的拷问 + 维度表。非法 type → exit 1
 *   init <slug> <type> <branch> [user] [datetime]     → 建需求夹 + 发号,stdout=需求号。非法/撞名 → exit 1
 *   list <slug> [query]                               → 列需求夹元数据 JSON;query 按 id/title/branch 模糊过滤。项目不存在 → exit 1
 *   validate <docPath> [slug]                         → 验 plan.md/草稿结构,JSON {ok,errors}。非法→1,读不了→2
 *   classify [projectRoot]                            → 扫项目目录判类型,JSON {type,subtype,evidence}。现算不落盘
 * review 们也调 `validate`/`list`(它们在消费 plan 的产物);这些活归 plan 这一处。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { classifyFiles, type ProjectType } from "../lib/project-type.ts";
import {
  buildRequirementId,
  requirementDir,
  isRequirementId,
  nowStamp,
  type RequirementType,
} from "../lib/requirement.ts";
import { projectDir } from "../lib/paths.ts";
import { readFileOrExit, expandTilde } from "../lib/store.ts";

// ── 类型 ────────────────────────────────────────────────────────────────
/** 一个 type 的全部提问材料(拷问 + 固定维度)。 */
interface TypeQuestions {
  soul: string;       // 两问(含 🟢/🔴 判据与 BAD/GOOD 示范)
  dimensions: string; // 维度表(含红旗引语)
}

/** 一个需求夹的元数据(list 输出的一行)。 */
interface RequirementEntry {
  id: string;
  type: string;
  branch: string;
  title: string | null;
  hasPlan: boolean;
  hasPlanReview: boolean;
  hasEngReview: boolean;
  hasAutoplan: boolean;
  hasScenarios: boolean;
  hasReview: boolean;   // 派生:三种评审任一存在(= 评审过)
}

// ── questions:按 type 的拷问 + 维度(按需加载,省上下文)──────────────────────
const QUESTIONS: Record<string, TypeQuestions> = {
  feature: {
    soul: `Q1: Is this requirement real or do you just think it should exist?
  🟢 Pass: can name the source (issue/user feedback/data) — "Operations reported
    manual export takes 2 hours daily"
  🔴 Red flag: "Feels like we should have it" / "Other products have it" / "Might need it someday"
  Example:
    BAD: "OK, let me plan that" → starts immediately
    GOOD: "Who asked for this? How do they work around it now?"

Q2: What happens if we don't do this?
  🟢 Pass: can name specific cost (time/money/complaints/outages)
  🔴 Red flag: "Nothing really, just want to improve it"
  Example:
    BAD: "It works without it, just want to complete the feature set"
    GOOD: "Every 'improvement' costs someone code, test, and debug cycles.
      Whose specific action does this save?"`,
    dimensions: `| # | Dimension | Red Flags |
|---|-----------|-----------|
| F3 | Wedge — what is the smallest version that pays off THIS WEEK? Push hard. | "it is only useful once ALL of it is done" |
| F4 | Evidence basis — documented source? prior art? or pure inference? | "should work" / "it is popular" |

Wedge follow-through (F3): counter ready when the user resists — "if the small
version has no value, the value is not thought through; it does not mean it must be big."
- User narrows → scope locks to the wedge. The cut-off part has NO record
  mechanism — say so plainly: it stays in your head; run /plan again when its time comes.
- User insists on full scope → fine, scope = everything; digestion happens at
  /scenarios, from the Narrowest Wedge defined in plan.md.`,
  },
  fix: {
    soul: `Q1: What exactly is broken? (Proof, not assumption)
  🟢 Pass: concrete evidence — "log line at 2026-06-13T10:23: NullPointer at OrderService:142,
    reproduced with orderId=99999"
  🔴 Red flag: "I think / someone reported it might be broken" (no reproduction = guessing)
  Example:
    BAD: "Order export sometimes fails"
    GOOD: "10K-row export → 504 after 30s (prod log 06-10). Reproduced locally:
      1K rows ok, 5K rows 15s, 10K rows times out. Root cause: streaming not chunked."

Q2: Root cause — what exactly in the code produced this bug?
  🟢 Pass: codegraph trace from symptom to root line — pin file:line, explain mechanism
  🔴 Red flag: "probably a race condition / maybe null pointer" (didn't look at code)
  Example:
    BAD: "Looks like a timeout somewhere in the controller"
    GOOD: "codegraph trace: OrderExportController.export() → ExportService.build()
      loops all rows into single StringBuilder, no flush → O(n) memory → GC thrash
      → 30s timeout. Fix: stream in chunks of 1K."`,
    dimensions: `| # | Dimension | Red Flags |
|---|-----------|-----------|
| F3 | Confirmation — is this really a bug, or intended behaviour? Tested the spec? | "looks wrong" (didn't check what it's supposed to do) |
| F4 | Blast radius — what else touches the same code? Could the fix break callers? | "just change that one line" (didn't read callers) |`,
  },
  refactor: {
    soul: `Q1: What forces you to change this?
  🟢 Pass: specific incident — "Last time I added a field, 17 files changed,
    3 days, staging exploded once"
  🔴 Red flag: "Code is terrible" / "Doesn't follow best practices" / "Bad architecture"
  Example:
    BAD: "OK, let me see how to refactor" → no evidence asked
    GOOD: "Where exactly does it hurt? Last time this caused overtime or an outage?
      If it's just 'ugly to look at', not refactoring might be the better choice."

Q2: What must absolutely NOT change?
  🟢 Pass: lists external contracts + codegraph callers, confirms each:
    "Can this method signature change? Can this return type change?"
  🔴 Red flag: "Internal changes, won't affect externals" (almost certainly false)
  Example:
    BAD: "Refactoring won't affect anything outside"
    GOOD: "OrderService is called by 4 modules. Are all 4 maintained by you?
      If not, those interfaces cannot change. Agreed?"`,
    dimensions: `| # | Dimension | Red Flags |
|---|-----------|-----------|
| R3 | Wedge — which independent slice hurts most and pays off this week if cut first? | "refactor the whole project at once" |
| R4 | Verification — test suite coverage? manual regression checklist? | "equivalent transformation, cannot break" |

Wedge follow-through (R3): counter ready when the user resists — "if the small
version has no value, the value is not thought through; it does not mean it must be big."
- User narrows → scope locks to the wedge. The cut-off part has NO record
  mechanism — say so plainly: it stays in your head; run /plan again when its time comes.
- User insists on full scope → fine, scope = everything; digestion happens at
  /scenarios, from the Narrowest Wedge defined in plan.md.`,
  },
};

// ── validate:plan.md 结构校验(冻结文档的唯一结构关卡)────────────────────────
/** 冻结 design doc 的全部合法段名,全部由 plan 一次产出(文档落盘即定格,无下游回填段)。
 *  十二段全部必在场:无内容的段显式写"无",缺段与"漏填"在冻结文档里有歧义,故不许整段省略。 */
export const SECTION_SET: ReadonlySet<string> = new Set([
  "## Problem Statement",
  "## Status Quo",
  "## Existing Architecture",
  "## Premises",
  "## Cross-Model Perspective",
  "## Constraints",
  "## Narrowest Wedge",
  "## Approaches Considered",
  "## Recommended Approach",
  "## Risks & Drawbacks",
  "## Dependencies",
  "## Open Questions",
]);

// plan 落盘时必须在场的段:十二段全必在(无内容写"无",不许整段缺席)。
// Existing Architecture 三类需求都写(feature 写周边接入点,非深读全图)。
const PLAN_REQUIRED_SECTIONS: readonly string[] = [...SECTION_SET];

/** 判定某个 `## ` 段标题是否作为整行出现在文本中。 */
export function hasSection(text: string, header: string): boolean {
  const escaped = header.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}\\s*$`, "m").test(text);
}

/**
 * 校验可选的 supersedes 头。形状必须严格三行:`---` / `supersedes: <需求号>` / `---`,别的键一律拒。
 * @returns 错误列表 + 剥头之后的正文(供段名检查)+ 解析出的 supersedes 值
 */
export function checkOptionalHeader(doc: string): { errors: string[]; body: string; supersedes: string | null } {
  if (!doc.startsWith("---\n")) {
    return { errors: [], body: doc, supersedes: null };
  }
  const m = doc.match(/^---\n([^\n]*)\n---\n?/);
  if (!m) {
    return { errors: ["unclosed frontmatter (only a single `supersedes: <requirement-id>` line is allowed)"], body: doc, supersedes: null };
  }
  const kv = m[1]!.match(/^supersedes:\s*(\S+)\s*$/);
  if (!kv) {
    return { errors: [`illegal header line "${m[1]}" (only \`supersedes: <requirement-id>\` is allowed)`], body: doc.slice(m[0].length), supersedes: null };
  }
  if (!isRequirementId(kv[1]!)) {
    return { errors: [`supersedes value "${kv[1]}" is not a requirement id (USER-TYPE-BRANCH-YYYYMMDD-HHMMSS)`], body: doc.slice(m[0].length), supersedes: null };
  }
  return { errors: [], body: doc.slice(m[0].length), supersedes: kv[1]! };
}

/**
 * 纯逻辑:校验设计文档结构。
 * ① 可选 supersedes 头合法;② 每个 `## ` 段在 SECTION_SET 内;③ 必备十二段在场且正文非空。
 * @returns 错误列表(空 = 全合法)
 */
export function validateDesignDoc(doc: string): string[] {
  const { errors, body: rawBody } = checkOptionalHeader(doc);
  const body = stripFences(rawBody); // 结构判据一律在剥围栏后的文本上做

  // 裸 supersedes 行守卫:正文里的裸行说明作者想 supersede 但格式手滑,在落盘前咬住(围栏示例已剥,不误伤)
  if (/^supersedes:/m.test(body)) {
    errors.push("bare `supersedes:` line in body — use the 3-line frontmatter block: --- / supersedes: <requirement-id> / ---");
  }
  for (const line of body.split("\n")) {
    const m = line.match(/^(##\s+.+?)\s*$/);
    if (m && !SECTION_SET.has(m[1]!)) {
      errors.push(`illegal section name: "${m[1]}"`);
    }
  }
  for (const sec of PLAN_REQUIRED_SECTIONS) {
    if (!hasSection(body, sec)) {
      errors.push(`missing required section: "${sec}"`);
      continue;
    }
    const content = sectionBody(body, sec);
    if (content === null || content.trim().length === 0) {
      errors.push(`required section is empty: "${sec}"`);
    }
  }
  return errors;
}

/** 剥掉 ``` 围栏代码块:围栏里引用的 `## 标题` 是示例不是段名,不进结构判据。 */
function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

/** 取某 `## ` 段的正文(到下一个 `## ` 或文末)。段不存在 → null。 */
function sectionBody(text: string, header: string): string | null {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === header);
  if (start < 0) {
    return null;
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

// ── list:列项目下所有需求夹 ───────────────────────────────────────────────
/** 从 plan.md 取第一行标题(# 后面的文字)。 */
function readTitle(path: string): string | null {
  try {
    const m = readFileSync(path, "utf8").match(/^# (.+)$/m);
    return m ? m[1]!.trim() : null;
  } catch {
    return null;
  }
}

/** 扫项目目录,返回每个合法需求夹的元数据(按需求号倒序,最新在前)。项目目录不存在 → null。 */
/** 列需求夹元数据;给了 query 则按 id/title/branch 模糊过滤(大小写不敏感)。项目目录不存在 → null。 */
function listRequirements(slug: string, query?: string): RequirementEntry[] | null {
  const proj = expandTilde(projectDir(slug));
  if (!existsSync(proj)) {
    return null;
  }
  const q = query?.toLowerCase().trim();
  const entries: RequirementEntry[] = [];
  for (const d of readdirSync(proj, { withFileTypes: true })) {
    if (!d.isDirectory()) {
      continue;
    }
    const m = d.name.match(/^([a-z0-9_]+)-(feature|refactor|fix)-([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)-(\d{8}-\d{6})$/);
    if (!m) {
      continue;
    }
    const reqDir = `${proj}/${d.name}`;
    const files = readdirSync(reqDir);
    const hasPlan = existsSync(`${reqDir}/plan.md`);
    // 评审产物是时间戳文件 <type>-<dt>.md,按前缀判在场(不再认裸名)
    const hasPlanReview = files.some((f) => f.startsWith("plan-review-"));
    const hasEngReview = files.some((f) => f.startsWith("eng-review-"));
    const hasAutoplan = files.some((f) => f.startsWith("autoplan-"));
    const title = hasPlan ? readTitle(`${reqDir}/plan.md`) : null;
    // query 过滤:命中 id / title / branch 任一即保留
    if (q && !(d.name.toLowerCase().includes(q) || (title?.toLowerCase().includes(q) ?? false) || m[3]!.toLowerCase().includes(q))) {
      continue;
    }
    entries.push({
      id: d.name,
      type: m[2]!,
      branch: m[3]!,
      title,
      hasPlan,
      hasPlanReview,
      hasEngReview,
      hasAutoplan,
      hasScenarios: existsSync(`${reqDir}/scenarios.md`),
      hasReview: hasAutoplan || hasPlanReview || hasEngReview,
    });
  }
  entries.sort((a, b) => b.id.localeCompare(a.id));
  return entries;
}

// ── init:建需求夹 + 发号 ──────────────────────────────────────────────────
/** 非递归建夹:父目录可 recursive 先备好,需求夹本身必须独占新建(同秒撞名绝不静默合并进旧夹)。 */
function makeRequirementDir(slug: string, requirement: string): boolean {
  mkdirSync(expandTilde(projectDir(slug)), { recursive: true });
  try {
    mkdirSync(expandTilde(requirementDir(slug, requirement))); // 非 -p:已存在 → EEXIST
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") {
      return false;
    }
    throw e;
  }
}

/** 秒级时间戳 +n 秒(撞名重取用;时间戳是身份不是时钟,递增即换号)。 */
function bumpSeconds(datetime: string, n: number): string {
  const m = datetime.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/)!;
  const d = new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]! + n);
  return nowStamp(d);
}

/** 生成需求号并建夹。成功 → {id};失败 → {error}(参数非法 / 撞名不可解)。 */
function createRequirement(
  slug: string, type: RequirementType, branch: string, user: string, givenDt: string | undefined,
): { id: string } | { error: string } {
  if (slug.trim().length === 0) {
    return { error: "slug must be non-empty" };
  }
  let requirement: string;
  try {
    requirement = buildRequirementId({ user, type, branch, datetime: givenDt ?? nowStamp() });
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (makeRequirementDir(slug, requirement)) {
    return { id: requirement };
  }
  // 撞名:显式时间 = 调用方指定的身份,不替它换号;缺省时间 = 秒级递增重试(最多 3 次)
  if (givenDt !== undefined) {
    return { error: `requirement dir already exists: ${requirement}` };
  }
  for (let i = 1; i <= 3; i++) {
    const retry = buildRequirementId({ user, type, branch, datetime: bumpSeconds(requirement.slice(-15), i) });
    if (makeRequirementDir(slug, retry)) {
      return { id: retry };
    }
  }
  return { error: `requirement dir collision not resolvable: ${requirement}` };
}

// ── classify:判项目类型(扫目标项目目录,现算不落盘)────────────────────────────
// 靠"构建文件 + 源码/文档后缀占比",与语言无关(中文项目也准);不靠关键词。
const IGNORE_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "vendor", "coverage", ".next", ".turbo", "target", "__pycache__",
]);
const MAX_SCAN_DEPTH = 4; // 深层下钻上限,够找到信号又不扫爆大仓

/** 递归扫项目目录,收集(剔除忽略目录后的)所有文件名,深度有上限。 */
function scanFiles(root: string, depth = 0): string[] {
  if (depth > MAX_SCAN_DEPTH) {
    return [];
  }
  let out: string[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!IGNORE_DIRS.has(e.name) && !e.name.startsWith(".")) {
        out = out.concat(scanFiles(`${root}/${e.name}`, depth + 1));
      }
    } else {
      out.push(e.name);
    }
  }
  return out;
}

/** 扫项目根 → 判类型(software/document/mixed + subtype + evidence)。现算,不落盘。 */
export function classifyProject(root: string): ProjectType {
  const allFiles = scanFiles(root);
  let baseNames: string[] = [];
  try {
    baseNames = readdirSync(root, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    // 根读不了 → 空,classifyFiles 会按空仓兜底 software
  }
  return classifyFiles(allFiles, baseNames);
}

// ── 分发 ────────────────────────────────────────────────────────────────
/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "questions": {
      const type = process.argv[3] ?? "";
      const q = QUESTIONS[type];
      if (!q) {
        process.stderr.write(`plan questions: illegal type "${type}" (feature|refactor|fix)\n`);
        return 1;
      }
      process.stdout.write(`## Step 2 questions (${type})\n\n${q.soul}\n\n## Step 3.1 fixed dimensions (${type})\n\n${q.dimensions}\n`);
      return 0;
    }
    case "init": {
      const r = createRequirement(
        process.argv[3] ?? "",
        (process.argv[4] ?? "") as RequirementType,
        process.argv[5] ?? "",
        process.argv[6] ?? process.env["USER"] ?? "",
        process.argv[7],
      );
      if ("error" in r) {
        process.stderr.write(`plan init: ${r.error}\n`);
        return 1;
      }
      process.stdout.write(r.id);
      return 0;
    }
    case "list": {
      const entries = listRequirements(process.argv[3] ?? "", process.argv[4]);
      if (entries === null) {
        process.stderr.write(`plan list: project dir not found for slug "${process.argv[3] ?? ""}"\n`);
        return 1;
      }
      process.stdout.write(JSON.stringify(entries));
      return 0;
    }
    case "validate": {
      const path = process.argv[3] ?? "";
      const slug = process.argv[4]; // 可选:给了才做 supersedes 目标存在性检查
      const doc = readFileOrExit(path, "plan validate"); // 读不了 → exit 2(不返回)
      const errors = validateDesignDoc(doc);
      const { supersedes } = checkOptionalHeader(doc);
      if (slug && supersedes && !existsSync(expandTilde(requirementDir(slug, supersedes)))) {
        errors.push(`supersedes target not found: ${supersedes} (no such requirement folder under ${slug})`);
      }
      process.stdout.write(JSON.stringify({ ok: errors.length === 0, errors }));
      return errors.length === 0 ? 0 : 1;
    }
    case "classify": {
      // 入参是目标项目根(默认当前目录)。现算,不落盘。
      const root = process.argv[3] ?? process.cwd();
      process.stdout.write(JSON.stringify(classifyProject(root)));
      return 0;
    }
    default: {
      process.stderr.write(`plan: unknown subcommand "${cmd}" (questions|init|list|validate|classify)\n`);
      return 1;
    }
  }
}

function main(): void {
  process.exit(dispatch(process.argv[2] ?? ""));
}

if (import.meta.main) {
  main();
}
