/**
 * @fileoverview 选清单:按 diff 碰了什么 + 历史命中率,确定性地决定 review 派哪些审查清单。
 * 用法: bun checklist-select.ts <slug> (--from-files <file>... | --plan <plan-id>) [--<name>|--no-<name>|--all-checklists ...]
 *   读 references/ 实际清单 + diff-scope(scope) + checklist-stats(命中率,派生自 journal.jsonl),
 *   逐清单判 LOAD/SKIP + 原因,打印一张表。决策是纯函数,同输入同输出(无歧义)。
 * 消费方:review 的并行清单审查(读这张表决定跑哪些清单)。
 */
import { existsSync, readdirSync } from "node:fs";
import { computeFileScope, computePlanScope } from "../lib/scope-engine.ts";
import { isPlanId } from "../lib/project-paths.ts";
import { checklistStats, INSURANCE_CHECKLISTS } from "../lib/checklist-engine.ts";

/** 某清单何时相关:always=永远;code=任何代码改动;string[]=scope 命中其一。 */
type Rule = "always" | "code" | string[];

/** 一份清单的选择结果:加载/跳过 + 人读原因。 */
interface Selection {
  checklist: string;
  decision: "LOAD" | "SKIP";
  reason: string;
}

/** 旗标覆盖:强制开/强制关/全开(用户在 prompt 里推翻脚本判断)。 */
interface Flags {
  on: Set<string>;
  off: Set<string>;
  all: boolean;
}

/** 规则表:每份清单何时相关。references/ 有文件但这没列 → 默认按代码改动(decide 兜底)。 */
const CHECKLIST_RULES: Record<string, Rule> = {
  testing: "always",
  maintainability: "always",
  correctness: "code",
  engineering: "code",
  security: ["auth", "backend"],
  performance: ["backend", "frontend"],
  "data-migration": ["db"],
};

/** scope 规则是否命中。 */
function ruleHits(rule: Rule, scopeSet: Set<string>, hasCode: boolean): boolean {
  if (rule === "always") {
    return true;
  }
  if (rule === "code") {
    return hasCode;
  }
  return rule.some((s) => scopeSet.has(s));
}

/** 单清单判断:旗标 > 探测兜底 > scope > 命中率门控 > 加载。 */
function decide(
  checklist: string,
  scopeSet: Set<string>,
  hasCode: boolean,
  undetermined: boolean,
  tag: string,
  flags: Flags,
): Selection {
  if (flags.off.has(checklist)) {
    return { checklist, decision: "SKIP", reason: "forced off (--no flag)" };
  }
  if (flags.all || flags.on.has(checklist)) {
    return { checklist, decision: "LOAD", reason: "forced on (flag)" };
  }
  if (undetermined) {
    return { checklist, decision: "LOAD", reason: "fallback: scope undetermined" };
  }
  const rule = CHECKLIST_RULES[checklist] ?? "code";
  if (!ruleHits(rule, scopeSet, hasCode)) {
    return { checklist, decision: "SKIP", reason: "scope-miss" };
  }
  if (Array.isArray(rule) && tag === "GATE_CANDIDATE" && !INSURANCE_CHECKLISTS.has(checklist)) {
    return { checklist, decision: "SKIP", reason: "gated (0 findings in 10+ reviews)" };
  }
  const reason = INSURANCE_CHECKLISTS.has(checklist)
    ? "scope-hit (insurance)"
    : rule === "always"
      ? "always-on"
      : rule === "code"
        ? "code change"
        : "scope-hit";
  return { checklist, decision: "LOAD", reason };
}

/** 纯函数:清单册 + scope + stack + 命中率 tag + 旗标 → 每份清单 LOAD/SKIP。可注入供测试。 */
export function selectChecklists(
  roster: string[],
  scopes: string[],
  stacks: string[],
  tags: Map<string, string>,
  flags: Flags,
  baseUnresolved = false,
): Selection[] {
  const scopeSet = new Set(scopes);
  const hasCode = scopeSet.has("backend") || scopeSet.has("frontend");
  // 兜底全跑(宁多勿漏)的两种情形:探测全空(空 diff),或 base 没解析(diff 根本算不出,
  // 此时 scopes 为空是假象不是真无改动),都不能据此缩小审查面。
  const undetermined = baseUnresolved || (scopes.length === 0 && stacks.length === 0);
  return roster
    .map((c) => decide(c, scopeSet, hasCode, undetermined, tags.get(c) ?? "ACTIVE", flags))
    .sort((a, b) => a.checklist.localeCompare(b.checklist));
}

/** 读领域审查清单名(去 .md)。清单住共享标准技能 coding-standards/references/;
 *  checklist.md 是 implement 的写时通用规则,不是领域审查清单,不入名册(不参与 scope 选择)。 */
function readRoster(): string[] {
  const dir = `${import.meta.dir}/../skills/coding-standards/references`;
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md") && f !== "checklist.md")
    .map((f) => f.slice(0, -3))
    .sort();
}

/** 解析旗标:--no-X(强制关)/ --X(强制开)/ --all-checklists(全开)。 */
function parseFlags(args: string[]): Flags {
  const on = new Set<string>();
  const off = new Set<string>();
  let all = false;
  for (const a of args) {
    if (a === "--all-checklists") {
      all = true;
    } else if (a.startsWith("--no-")) {
      off.add(a.slice(5));
    } else if (a.startsWith("--")) {
      on.add(a.slice(2));
    }
  }
  return { on, off, all };
}

/** 解析 `--from-files <f>...`:返回其后连续的非旗标参数(文件路径),遇下一个旗标即止
 *  (不跨过 --plan 等模式开关吞它的值);不存在 → null。 */
function parseFromFiles(args: string[]): string[] | null {
  const i = args.indexOf("--from-files");
  if (i < 0) {
    return null;
  }
  const out: string[] = [];
  for (const a of args.slice(i + 1)) {
    if (a.startsWith("--")) {
      break;
    }
    out.push(a);
  }
  return out;
}

/** 解析 `--plan <plan-id>`:审时按本计划的 tag 提交选清单(而非整分支);不存在 → null。 */
function parsePlan(args: string[]): string | null {
  const i = args.indexOf("--plan");
  return i >= 0 ? (args[i + 1] ?? "") : null;
}

/** 缺规则/缺文件的不一致 → 打 warn 到 stderr(不阻断,绝不静默)。 */
function warnInconsistencies(roster: string[]): void {
  for (const name of Object.keys(CHECKLIST_RULES)) {
    if (!roster.includes(name)) {
      process.stderr.write(
        `[warn] rule names "${name}" but references/${name}.md is missing — skipped\n`,
      );
    }
  }
  for (const name of roster) {
    if (!(name in CHECKLIST_RULES)) {
      process.stderr.write(`[warn] "${name}" has no rule — defaulting to code-change\n`);
    }
  }
}

/** 打印 LOAD/SKIP 表 + 汇总行(给 LLM 读,决定跑哪些清单)。 */
function printTable(selections: Selection[]): void {
  process.stdout.write("checklist        decision  reason\n");
  for (const s of selections) {
    process.stdout.write(`${s.checklist.padEnd(16)} ${s.decision.padEnd(8)} ${s.reason}\n`);
  }
  const load = selections.filter((s) => s.decision === "LOAD").map((s) => s.checklist);
  const skip = selections.filter((s) => s.decision === "SKIP").map((s) => s.checklist);
  process.stdout.write(
    `\nLOAD: ${load.join(", ") || "(none)"}\nSKIP: ${skip.join(", ") || "(none)"}\n`,
  );
}

function main(): void {
  const slug = process.argv[2] ?? "";
  if (slug.trim().length === 0) {
    process.stderr.write("checklist-select: <slug> is required\n");
    process.exit(1);
  }
  const rest = process.argv.slice(3);
  const files = parseFromFiles(rest);
  if (files !== null && files.length === 0) {
    process.stderr.write("checklist-select: --from-files needs at least one file path\n");
    process.exit(1);
  }
  const planId = parsePlan(rest);
  if (planId !== null && !isPlanId(planId)) {
    process.stderr.write(
      `checklist-select: --plan needs a valid plan-id (USER-BRANCH-YYYYMMDD-HHMMSS), got "${planId}"\n`,
    );
    process.exit(1);
  }
  // --from-files / --plan 是模式开关,不是清单旗标,从旗标解析里剔除。
  const flags = parseFlags(
    rest.filter((a) => a.startsWith("--") && a !== "--from-files" && a !== "--plan"),
  );

  const roster = readRoster();
  if (roster.length === 0) {
    process.stderr.write("checklist-select: no checklists found in references/\n");
    process.exit(2);
  }
  warnInconsistencies(roster);

  // 必须指明取 scope 的方式:写时从计划声明文件(--from-files);审时按本计划 tag 提交
  // (--plan,多计划同分支时只算本计划)。两者都没给 → 无从确定改动范围,拒。
  if (files !== null && planId !== null) {
    process.stderr.write(
      "checklist-select: --from-files and --plan are mutually exclusive — pass exactly one\n",
    );
    process.exit(1);
  }
  if (files === null && planId === null) {
    process.stderr.write("checklist-select: pass --from-files <file>... or --plan <plan-id>\n");
    process.exit(1);
  }
  const { scopes, stacks, baseResolved } =
    files !== null
      ? computeFileScope(files, process.cwd())
      : computePlanScope(planId as string, process.cwd());
  // 审时按历史命中率门控省 token;写时(--from-files)不门控:写代码是预防,
  // scope 命中的领域标准都该加载,不能因"过去审查没在此领域抓到问题"就省掉。
  const tags = new Map<string, string>();
  if (files === null) {
    for (const a of checklistStats(slug)) {
      tags.set(a.checklist, a.tag);
    }
  }

  // base 没解析 → diff 算不出,scope 空是假象 → 全 LOAD 兜底,不据假 scope 缩小审查面。
  printTable(selectChecklists(roster, scopes, stacks, tags, flags, !baseResolved));
  process.exit(0);
}

if (import.meta.main) {
  main();
}
