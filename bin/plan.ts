/**
 * @fileoverview plan skill 的入口:搞 plan.md + 计划夹的全部操作(多命令分发)。
 * 用法: bun plan.ts <cmd> ...
 *   questions                                         → 打印诊断问题池子(挑相关的问)
 *   init <slug> <branch> [user] [datetime]            → 建计划夹 + 发号,stdout=计划号(branch 取当前 git 分支,内部 sanitize 成小写 kebab)。非法/撞名 → exit 1
 *   current <slug> [branch]                           → stdout=当前计划号(branch 空=detached HEAD→空),无→空串
 *   list <slug> [branch]                              → stdout=候选计划号(branch 空=detached HEAD→空),新→旧、一行一个。多个时供 skill 消歧
 *   validate <docPath> [slug]                         → 验 plan.md/草稿结构,JSON {ok,errors}。非法→1,读不了→2
 * review 们也调 `validate`/`list`(它们在消费 plan 的产物);这些活归 plan 这一处。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { planDir, isPlanId, projectDir, sanitizeBranch, planBranch } from "../lib/paths.ts";
import { getTimestamp, isValidTimestamp } from "../lib/timestamp.ts";
import { readFileOrExit, expandTilde } from "../lib/fs.ts";
import { extractSectionBody, fenceAwareSectionBody } from "../lib/section.ts";

/** 计划号的三段构成(USER / BRANCH / 秒级 datetime)。 */
export interface PlanIdParts {
  user: string;     // 系统用户名(消毒后入 USER 槽)
  branch: string;   // 分支名(必填;小写字母数字横线)
  datetime: string; // YYYYMMDD-HHMMSS(plan 落盘那一刻,秒级防撞)
}

/** plan.md 由 plan 一次产出的必备段名(下游评审只追加 REVIEW REPORT 附录,不动这些)。 */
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

/** 评审追加的可选段:评审前的 plan.md 还没有它们;评审后 eng-review 写进正文。
 *  ## Decision Audit Trail 是 autoplan 的中间产物(汇总进 REVIEW REPORT 后删除)。 */
export const PLAN_OPTIONAL_SECTIONS: ReadonlySet<string> = new Set([
  "## Decision Audit Trail",
  "## Implementation Contract",
  "## Failure Modes",
  "## Implementation Tasks",
  "## REVIEW REPORT",
]);

/** 落盘必在的段:十二段全必在,无内容写"无",不许整段缺席。附录段不在此列。 */
const PLAN_REQUIRED_SECTIONS: readonly string[] = [...PLAN_SECTIONS];

/** plan 的实质内容段:plan 一次产出的十二段 + eng-review 写的 Implementation Contract/Failure Modes/
 *  Implementation Tasks。评审审定的就是这些,改它们 = 实质变。附录段(REVIEW REPORT/Decision Audit Trail)
 *  不在内,故评审追加报告不算实质改动。 */
const PLAN_SUBSTANCE_SECTIONS: readonly string[] = [
  ...PLAN_SECTIONS,
  "## Implementation Contract",
  "## Failure Modes",
  "## Implementation Tasks",
];

/** 一个诊断问题池子:挑跟这次活儿相关的角度问,不沾边的跳过。每个角度的方括号
 *  标注就是它的触发条件(总是 / 改 bug / 开新能力 / 动现存代码 / 重构),不靠预先
 *  判工作类型来分流。一次一问、顺序合理、判答(🟢 过 / 🔴 顶回去 / 🟡 存疑入 Open Questions)。 */
const DIAGNOSTIC_QUESTIONS = `## Diagnostic Questions

A pool of angles — ask the ones that matter for THIS work, drop the rest. One question at a
time, in a sensible order; never recite as a checklist. Each angle's bracket tag is its
trigger: if it doesn't apply to this work, skip it.

Q — Should this be done at all? What is the concrete pain? [always]
  🟢 Pass: points to a concrete source — issue / user feedback / log line / data / a real code smell; can name the cost of NOT doing it (for a bug, quantify the harm happening now: scope / frequency / severity)
  🔴 Red flag: "feels like we should" / "the code is messy" / "someone mentioned it" / "happens occasionally, probably fine"

Q — What exactly, and what is explicitly OUT? [always]
  🟢 Pass: concrete behaviour/scope PLUS an explicit non-goal (what this round will NOT touch)
  🔴 Red flag: "build an X system" (vague) / states scope but draws no boundary

Q — Is the bug real, and can you reproduce it? [fixing a bug — web search for known issues]
  🟢 Pass: has repro steps / logs / a stack trace; checked whether it is a known or already-fixed issue
  🔴 Red flag: "a user said it's broken" with no reproduction

Q — Where is the root cause? [fixing a bug]
  🟢 Pass: located to file:line with the trigger chain (ask "why" until the root, not the symptom)
  🔴 Red flag: "let me just add a null check and see"

Q — Has anyone solved this already? [opening a new capability — web search]
  🟢 Pass: searched; lists existing libraries / patterns / prior art, each with a source
  🔴 Red flag: jumps to "I'll write my own" without looking

Q — Adopt an existing solution, or build your own? [when a real alternative exists]
  🟢 Pass: picks one explicitly, with a reason
  🔴 Red flag: defaults to building without comparing

Q — If building your own, why is it better? [choosing to build — web verify]
  🟢 Pass: names the specific shortcoming of the mature option AND how yours fixes it
  🔴 Red flag: "simpler" / "fits us better" with no evidence

Q — Is there test coverage protecting what you will touch? [changing existing code]
  🟢 Pass: tests cover this area, runnable and green — a real safety net exists
  🔴 Red flag: wants to change battle-tested code with no tests (solid tests are the precondition for safe change)

Q — Target structure + steps, and how do you keep it behaviour-preserving? [restructuring]
  🟢 Pass: a clear target shape AND an incremental step plan AND leans on tests, adding no new functionality mid-way
  🔴 Red flag: "I'll restructure as I go" / sneaks in logic changes along the way

Q — Blast radius + red lines. [always]
  🟢 Pass: lists callers/modules affected (codegraph) AND names what must NOT change
  🔴 Red flag: "just this one spot, nothing else" / "internal only"`;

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

/**
 * 某分支上的"当前计划" = BRANCH 段匹配该分支的计划里 datetime 最新的;无 → null。
 * 分支过滤只在这一层,getLatestPlanId 保持纯全局工具不变。
 */
export function latestPlanForBranch(names: string[], branch: string): string | null {
  return getLatestPlanId(names.filter((n) => planBranch(n) === branch));
}

/** plan 实质内容的指纹(sha256 前 16 位)。只取实质段正文 → 评审追加 REVIEW REPORT 不改指纹,
 *  唯实质内容变了才变;据此判 eng-review 对当前 plan 是否仍有效(陈旧检测)。
 *  缺段按空串计,指纹不因"段未写"与"段空"抖动。 */
export function planSubstanceHash(doc: string): string {
  const parts = PLAN_SUBSTANCE_SECTIONS.map((sec) => `${sec}\n${(fenceAwareSectionBody(doc, sec) ?? "").trim()}`);
  return createHash("sha256").update(parts.join("\n\n")).digest("hex").slice(0, 16);
}

/** 判定某个 `## ` 段标题是否作为整行出现在文本中。 */
export function hasSection(text: string, header: string): boolean {
  const escaped = header.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}\\s*$`, "m").test(text);
}

/**
 * 校验 plan.md 结构:① 每个 `## ` 段在 PLAN_SECTIONS 或 PLAN_OPTIONAL_SECTIONS 内;
 * ② 必备十二段在场且正文非空;③ REVIEW REPORT 附录若出现,必须恰一次且在末尾(删旧写新的不变量)。
 * plan.md 没有 frontmatter:不再支持 supersede 头(方案要改就原地改,评审和 /plan 都可编辑)。
 * @returns 错误列表(空 = 全合法)
 */
export function validatePlanDoc(doc: string): string[] {
  const errors: string[] = [];
  const body = stripFences(doc); // 结构判据一律在剥围栏后的文本上做
  for (const line of body.split("\n")) {
    const m = line.match(/^(##\s+.+?)\s*$/);
    if (m && !PLAN_SECTIONS.has(m[1]!) && !PLAN_OPTIONAL_SECTIONS.has(m[1]!)) {
      errors.push(`illegal section name: "${m[1]}"`);
    }
  }
  for (const sec of PLAN_REQUIRED_SECTIONS) {
    if (!hasSection(body, sec)) {
      errors.push(`missing required section: "${sec}"`);
      continue;
    }
    const content = extractSectionBody(body, sec);
    if (content === null || content.trim().length === 0) {
      errors.push(`required section is empty: "${sec}"`);
    }
  }
  // REVIEW REPORT 是评审追加的附录:整套设计按"单份且在末尾"解析(删旧写新)。守住这条,
  // 否则残留的旧 REPORT / 评审后误插的段都会悄悄通过。
  const headers = body.split("\n")
    .map((l) => l.match(/^(##\s+.+?)\s*$/)?.[1])
    .filter((h): h is string => h !== undefined);
  const reportCount = headers.filter((h) => h === "## REVIEW REPORT").length;
  if (reportCount > 1) {
    errors.push("duplicate `## REVIEW REPORT` — the review appendix must appear at most once (delete-old-write-new)");
  }
  if (reportCount > 0 && headers[headers.length - 1] !== "## REVIEW REPORT") {
    errors.push("`## REVIEW REPORT` must be the last `## ` section (the review appendix is appended at the end)");
  }
  return errors;
}

/** 剥掉 ``` 围栏代码块:围栏里的内容是引文,不进结构/判据。 */
function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

/** USER 槽消毒:内部 `-`/空白/斜杠 → `_`,再剔除 [A-Za-z0-9_] 之外的字符。 */
function sanitizeUser(value: string): string {
  const cleaned = value
    .replace(/[-/\s]+/g, "_")
    .replace(/[^A-Za-z0-9_]/g, "");
  return cleaned.length ? cleaned : "anon";
}

/** 读项目夹下所有子夹名(候选计划号);夹不存在 → 空数组。 */
function readPlanDirNames(slug: string): string[] {
  try {
    return readdirSync(expandTilde(projectDir(slug)), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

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
  // 分支名取自当前 git 分支(由 skill 读传入):规整成小写 kebab 再发号,与定位侧同一函数,保证可比。
  const safeBranch = sanitizeBranch(branch);
  let planId: string;
  try {
    planId = buildPlanId({ user, branch: safeBranch, datetime: givenDt ?? getTimestamp() });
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
    const retry = buildPlanId({ user, branch: safeBranch, datetime: bumpSeconds(planId.slice(-15), i) });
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
      process.stdout.write(`${DIAGNOSTIC_QUESTIONS}\n`);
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
      const doc = readFileOrExit(path, "plan validate");
      const errors = validatePlanDoc(doc);
      process.stdout.write(JSON.stringify({ ok: errors.length === 0, errors }));
      return errors.length === 0 ? 0 : 1;
    }
    case "substance-hash": {
      const path = process.argv[3] ?? "";
      const doc = readFileOrExit(path, "plan substance-hash");
      process.stdout.write(planSubstanceHash(doc));
      return 0;
    }
    case "current": {
      // 定位当前计划:给了分支 → 该分支上 datetime 最新。
      // 空分支(detached HEAD)→ 返回空(不跌全局——否则会把别的分支计划当当前计划)。
      const slug = process.argv[3] ?? "";
      const rawBranch = (process.argv[4] ?? "").trim();
      if (!slug) {
        process.stderr.write("plan current: usage: plan.ts current <slug> [branch]\n");
        return 1;
      }
      if (!rawBranch) {
        process.stdout.write("");
        return 0;
      }
      const dirs = readPlanDirNames(slug);
      const id = latestPlanForBranch(dirs, sanitizeBranch(rawBranch));
      process.stdout.write(id ?? "");
      return 0;
    }
    case "list": {
      // 列候选计划号(给了分支 → 只列该分支),datetime 新→旧、一行一个。多个时给 skill 消歧用。
      // 空分支(detached HEAD)→ 返回空(不列全部——否则会把别的分支计划当当前分支候选)。
      const slug = process.argv[3] ?? "";
      const rawBranch = (process.argv[4] ?? "").trim();
      if (!slug) {
        process.stderr.write("plan list: usage: plan.ts list <slug> [branch]\n");
        return 1;
      }
      if (!rawBranch) {
        process.stdout.write("");
        return 0;
      }
      const branch = sanitizeBranch(rawBranch);
      const ids = readPlanDirNames(slug)
        .filter(isPlanId)
        .filter((n) => branch.length === 0 || planBranch(n) === branch)
        .sort((a, b) => b.slice(-15).localeCompare(a.slice(-15)));
      process.stdout.write(ids.join("\n"));
      return 0;
    }
    default: {
      process.stderr.write(`plan: unknown subcommand "${cmd}" (questions|init|validate|substance-hash|current|list)\n`);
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
