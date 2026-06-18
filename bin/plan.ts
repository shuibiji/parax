/**
 * @fileoverview plan skill 的入口:搞 plan.md + 计划夹的全部操作(多命令分发)。
 * 用法: bun plan.ts <cmd> ...
 *   questions <feature|refactor|fix>                  → 打印该 type 的拷问 + 维度表。非法 type → exit 1
 *   init <slug> <type> <branch> [user] [datetime]     → 建计划夹 + 发号,stdout=计划号。非法/撞名 → exit 1
 *   current <slug>                                   → stdout=当前(最新)计划号,无→空串
 *   validate <docPath> [slug]                         → 验 plan.md/草稿结构,JSON {ok,errors}。非法→1,读不了→2
 * review 们也调 `validate`/`list`(它们在消费 plan 的产物);这些活归 plan 这一处。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import {
  buildPlanId,
  planDir,
  getLatestPlanId,
  type PlanType,
} from "../lib/plan-id.ts";
import { getTimestamp } from "../lib/timestamp.ts";
import { projectDir } from "../lib/paths.ts";
import { readFileOrExit, expandTilde } from "../lib/fs.ts";
import { validateDesignDoc, checkOptionalHeader } from "../lib/plan-doc.ts";

// 类型
/** 一个 type 的全部提问材料(拷问 + 固定维度)。 */
interface TypeQuestions {
  soul: string;       // 两问(含 🟢/🔴 判据与 BAD/GOOD 示范)
  dimensions: string; // 维度表(含红旗引语)
}


// questions:按 type 的拷问 + 维度(按需加载,省上下文)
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


// init:建计划夹 + 发号
/** 非递归建夹:父目录可 recursive 先备好,计划夹本身必须独占新建(同秒撞名绝不静默合并进旧夹)。 */
function makePlanDir(slug: string, requirement: string): boolean {
  mkdirSync(expandTilde(projectDir(slug)), { recursive: true });
  try {
    mkdirSync(expandTilde(planDir(slug, requirement))); // 非 -p:已存在 → EEXIST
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
  slug: string, type: PlanType, branch: string, user: string, givenDt: string | undefined,
): { id: string } | { error: string } {
  if (slug.trim().length === 0) {
    return { error: "slug must be non-empty" };
  }
  let requirement: string;
  try {
    requirement = buildPlanId({ user, type, branch, datetime: givenDt ?? getTimestamp() });
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (makePlanDir(slug, requirement)) {
    return { id: requirement };
  }
  // 撞名:显式时间 = 调用方指定的身份,不替它换号;缺省时间 = 秒级递增重试(最多 3 次)
  if (givenDt !== undefined) {
    return { error: `requirement dir already exists: ${requirement}` };
  }
  for (let i = 1; i <= 3; i++) {
    const retry = buildPlanId({ user, type, branch, datetime: bumpSeconds(requirement.slice(-15), i) });
    if (makePlanDir(slug, retry)) {
      return { id: retry };
    }
  }
  return { error: `requirement dir collision not resolvable: ${requirement}` };
}

// 分发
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
      const r = createPlan(
        process.argv[3] ?? "",
        (process.argv[4] ?? "") as PlanType,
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
    case "validate": {
      const path = process.argv[3] ?? "";
      const slug = process.argv[4]; // 可选:给了才做 supersedes 目标存在性检查
      const doc = readFileOrExit(path, "plan validate"); // 读不了 → exit 2(不返回)
      const errors = validateDesignDoc(doc);
      const { supersedes } = checkOptionalHeader(doc);
      if (slug && supersedes && !existsSync(expandTilde(planDir(slug, supersedes)))) {
        errors.push(`supersedes target not found: ${supersedes} (no such requirement folder under ${slug})`);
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
