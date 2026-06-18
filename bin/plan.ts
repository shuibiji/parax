/**
 * @fileoverview plan skill 的入口:搞 plan.md + 计划夹的全部操作(多命令分发)。
 * 用法: bun plan.ts <cmd> ...
 *   questions                                         → 打印统一诊断拷问 + 维度表(不分 type)
 *   init <slug> <branch> [user] [datetime]            → 建计划夹 + 发号,stdout=计划号。非法/撞名 → exit 1
 *   current <slug>                                   → stdout=当前(最新)计划号,无→空串
 *   validate <docPath> [slug]                         → 验 plan.md/草稿结构,JSON {ok,errors}。非法→1,读不了→2
 * review 们也调 `validate`/`list`(它们在消费 plan 的产物);这些活归 plan 这一处。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { planDir, isPlanId, projectDir } from "../lib/paths.ts";
import { getTimestamp, isValidTimestamp } from "../lib/timestamp.ts";
import { readFileOrExit, expandTilde } from "../lib/fs.ts";


/** 剥掉 ``` 围栏代码块:围栏里的内容是引文,不进结构/判据。 */
function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

/** 取某 `## ` 段的正文(到下一个 `## ` 或文末);段不存在 → null。 */
function sectionBody(text: string, header: string): string | null {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === header);
  if (start < 0) {
    return null;
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##\s/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

export interface PlanIdParts {
  user: string;     // 系统用户名(消毒后入 USER 槽)
  branch: string;   // 分支名(必填;小写字母数字横线)
  datetime: string; // YYYYMMDD-HHMMSS(plan 落盘那一刻,秒级防撞)
}

/** USER 槽消毒:内部 `-`/空白/斜杠 → `_`,再剔除 [A-Za-z0-9_] 之外的字符。 */
function sanitizeUser(value: string): string {
  const cleaned = value
    .replace(/[-/\s]+/g, "_")
    .replace(/[^A-Za-z0-9_]/g, "");
  return cleaned.length ? cleaned : "anon";
}

/**
 * 构造计划号:{USER}-{BRANCH}-{YYYYMMDD}-{HHMMSS}。
 * @throws RangeError branch 缺或格式非法 / datetime 不符合全局时间规约
 */
export function buildPlanId(parts: PlanIdParts): string {
  if (!parts.branch || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(parts.branch)) {
    throw new RangeError(`buildPlanId: branch required (lowercase kebab), got "${parts.branch ?? "missing"}"`);
  }
  if (!isValidTimestamp(parts.datetime)) {
    throw new RangeError(`buildPlanId: datetime must be a real calendar time YYYYMMDD-HHMMSS, got "${parts.datetime}"`);
  }
  const user = sanitizeUser(parts.user).toLowerCase();
  return `${user}-${parts.branch}-${parts.datetime}`;
}

/**
 * 从一组夹名里取"当前计划" = datetime 最新的那个合法计划号;无合法项 → null。
 * 无状态:不关心计划走到哪一步——阶段由各 skill 看产物/git 自判。
 */
export function getLatestPlanId(names: string[]): string | null {
  const valid = names
    .filter(isPlanId)
    .sort((a, b) => a.slice(-15).localeCompare(b.slice(-15)));
  return valid.length ? valid[valid.length - 1]! : null;
}

/** plan.md 的全部合法段名(由 plan 一次产出,无下游回填段)。 */
export const PLAN_SECTIONS: ReadonlySet<string> = new Set([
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

/** 落盘必在的段:十二段全必在,无内容写"无",不许整段缺席。 */
const PLAN_REQUIRED_SECTIONS: readonly string[] = [...PLAN_SECTIONS];

/** 判定某个 `## ` 段标题是否作为整行出现在文本中。 */
export function hasSection(text: string, header: string): boolean {
  const escaped = header.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}\\s*$`, "m").test(text);
}

/**
 * 校验可选的 supersedes 头。形状必须严格三行:`---` / `supersedes: <计划号>` / `---`,别的键一律拒。
 * @returns 错误列表 + 剥头之后的正文(供段名检查)+ 解析出的 supersedes 值
 */
export function checkSupersedesHeader(doc: string): { errors: string[]; body: string; supersedes: string | null } {
  if (!doc.startsWith("---\n")) {
    return { errors: [], body: doc, supersedes: null };
  }
  const m = doc.match(/^---\n([^\n]*)\n---\n?/);
  if (!m) {
    return { errors: ["unclosed frontmatter (only a single `supersedes: <plan-id>` line is allowed)"], body: doc, supersedes: null };
  }
  const kv = m[1]!.match(/^supersedes:\s*(\S+)\s*$/);
  if (!kv) {
    return { errors: [`illegal header line "${m[1]}" (only \`supersedes: <plan-id>\` is allowed)`], body: doc.slice(m[0].length), supersedes: null };
  }
  if (!isPlanId(kv[1]!)) {
    return { errors: [`supersedes value "${kv[1]}" is not a plan id (USER-BRANCH-YYYYMMDD-HHMMSS)`], body: doc.slice(m[0].length), supersedes: null };
  }
  return { errors: [], body: doc.slice(m[0].length), supersedes: kv[1]! };
}

/**
 * 校验 plan.md 结构:① supersedes 头合法;② 每个 `## ` 段在 PLAN_SECTIONS 内;③ 必备十二段在场且正文非空。
 * @returns 错误列表(空 = 全合法)
 */
export function validatePlanDoc(doc: string): string[] {
  const { errors, body: rawBody } = checkSupersedesHeader(doc);
  const body = stripFences(rawBody); // 结构判据一律在剥围栏后的文本上做

  if (/^supersedes:/m.test(body)) {
    errors.push("bare `supersedes:` line in body — use the 3-line frontmatter block: --- / supersedes: <plan-id> / ---");
  }
  for (const line of body.split("\n")) {
    const m = line.match(/^(##\s+.+?)\s*$/);
    if (m && !PLAN_SECTIONS.has(m[1]!)) {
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

/** 诊断提问材料:灵魂拷问 + 固定维度表。 */
interface TypeQuestions {
  soul: string;
  dimensions: string;
}

/** 统一诊断拷问 + 固定维度(不分 type,LLM 按上下文自行裁量深浅)。 */
const UNIFIED_QUESTIONS: TypeQuestions = {
  soul: `Q1: What exactly is the change needed? (Concrete evidence, not assumption)
  🟢 Pass: can point to specific source — issue / user feedback / repro steps / log line / file:line
  🔴 Red flag: "Feels like we should" / "Other products have it" / "Someone said" / "Might need"
  Example:
    BAD: "Let me just do what you asked" → starts immediately without probing
    GOOD: "Where does the evidence come from? Show me the log / issue / code / repro."

Q2: What must NOT change, and what happens if we don't do this?
  🟢 Pass: lists external contracts + codegraph callers; can name cost of inaction (time/money/outages)
  🔴 Red flag: "Internal change, won't affect anything" / "Nothing bad if we skip it" / "Just that one line"
  Example:
    BAD: "Just an improvement" or "Just change that one line"
    GOOD: "These interfaces cannot change (3 external callers). Every cycle we delay costs 2h/day in manual work."`,
  dimensions: `| # | Dimension | Red Flags |
|---|-----------|-----------|
| D1 | Wedge — smallest independently verifiable slice that pays off THIS WEEK? Push hard. | "only useful once ALL of it is done" |
| D2 | Evidence — documented source? prior art? reproduction? codegraph trace? | "should work" / "it is popular" / "probably" |
| D3 | Blast radius — what else touches the same code? what callers could break? | "just change that one line" / "internal only" |
| D4 | Verification — how to confirm it worked? test coverage? manual checklist? | "equivalent transformation, cannot break" / "looks right" |

Wedge follow-through (D1): counter ready when the user resists — "if the small
version has no value, the value is not thought through; it does not mean it must be big."
- User narrows → scope locks to the wedge. The cut-off part has NO record
  mechanism — say so plainly: it stays in your head; run /plan again when its time comes.
- User insists on full scope → fine, scope = everything; digestion happens at
  /scenarios, from the Narrowest Wedge defined in plan.md.`,
};

/** 非递归建夹:父目录可 recursive 先备好,计划夹本身必须独占新建(同秒撞名绝不静默合并进旧夹)。 */
function makePlanDir(slug: string, planId: string): boolean {
  mkdirSync(expandTilde(projectDir(slug)), { recursive: true });
  try {
    mkdirSync(expandTilde(planDir(slug, planId))); // 非 -p:已存在 → EEXIST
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
  return getTimestamp(d);
}

/** 生成计划号并建夹。成功 → {id};失败 → {error}(参数非法 / 撞名不可解)。 */
function createPlan(
  slug: string, branch: string, user: string, givenDt: string | undefined,
): { id: string } | { error: string } {
  if (slug.trim().length === 0) {
    return { error: "slug must be non-empty" };
  }
  let planId: string;
  try {
    planId = buildPlanId({ user, branch, datetime: givenDt ?? getTimestamp() });
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (makePlanDir(slug, planId)) {
    return { id: planId };
  }
  // 撞名:显式时间 = 调用方指定的身份,不替它换号;缺省时间 = 秒级递增重试(最多 3 次)
  if (givenDt !== undefined) {
    return { error: `plan dir already exists: ${planId}` };
  }
  for (let i = 1; i <= 3; i++) {
    const retry = buildPlanId({ user, branch, datetime: bumpSeconds(planId.slice(-15), i) });
    if (makePlanDir(slug, retry)) {
      return { id: retry };
    }
  }
  return { error: `plan dir collision not resolvable: ${planId}` };
}

/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "questions": {
      process.stdout.write(
        `## Diagnostic Questions\n\n${UNIFIED_QUESTIONS.soul}\n\n## Fixed Dimensions\n\n${UNIFIED_QUESTIONS.dimensions}\n`
      );
      return 0;
    }
    case "init": {
      const r = createPlan(
        process.argv[3] ?? "",
        process.argv[4] ?? "",
        process.argv[5] ?? process.env["USER"] ?? "",
        process.argv[6],
      );
      if ("error" in r) {
        process.stderr.write(`plan init: ${r.error}\n`);
        return 1;
      }
      process.stdout.write(r.id);
      return 0;
    }
    case "validate": {
      const path = process.argv[3] ?? "";
      // slug 可选:给了才做 supersedes 目标存在性检查
      const slug = process.argv[4];
      const doc = readFileOrExit(path, "plan validate");
      const errors = validatePlanDoc(doc);
      const { supersedes } = checkSupersedesHeader(doc);
      if (slug && supersedes && !existsSync(expandTilde(planDir(slug, supersedes)))) {
        errors.push(`supersedes target not found: ${supersedes} (no such plan folder under ${slug})`);
      }
      process.stdout.write(JSON.stringify({ ok: errors.length === 0, errors }));
      return errors.length === 0 ? 0 : 1;
    }
    case "current": {
      // 定位当前计划 = 项目夹里 datetime 最新的那个计划夹(无 → 空串)。
      const slug = process.argv[3] ?? "";
      if (!slug) {
        process.stderr.write("plan current: usage: plan.ts current <slug>\n");
        return 1;
      }
      let dirs: string[] = [];
      try {
        dirs = readdirSync(expandTilde(projectDir(slug)), { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name);
      } catch {
        // 项目夹不存在 → 无计划
      }
      process.stdout.write(getLatestPlanId(dirs) ?? "");
      return 0;
    }
    default: {
      process.stderr.write(`plan: unknown subcommand "${cmd}" (questions|init|validate|current)\n`);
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
