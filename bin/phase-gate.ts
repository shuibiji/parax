/**
 * @fileoverview 流水线某阶段的前置门禁:读需求夹产物 → 判 PASS/FAIL → 退出码。
 * 用法:bun phase-gate.ts <phase> <slug> <req> [--json]
 *      phase ∈ scenarios (需求级;其余门禁在 skill Step 0 自己判,不调此脚本)。
 * scenarios 门:方案被审过才放行 —— autoplan.md(汇总,优先)或 plan-review.md(根本审)
 *   有其一 PASS/PASS_WITH_CONCERNS。eng-review 是技术补充,不单独开门。
 * 退出码契约:0 = PASS;1 = FAIL(未审/未过);2 = 产物损坏(评审文件在但缺 Verdict)/参数非法。
 */
import { existsSync } from "node:fs";
export const GATE_VERDICTS = ["PASS", "FAIL"] as const;
export type GateVerdict = (typeof GATE_VERDICTS)[number];
import { requirementDir } from "../lib/requirement.ts";
import { readText, expandTilde } from "../lib/store.ts";
import { parseAutoplanVerdict, type AutoplanVerdict } from "../lib/machine-lines.ts";

export function verdictToExit(verdict: GateVerdict): number {
  return verdict === "PASS" ? 0 : 1;
}

/** 读某评审文件的 Verdict。文件不存在 → undefined;存在但无顶格判决 → null;正常 → 判决值。 */
function reviewVerdict(reqDir: string, file: string): AutoplanVerdict | null | undefined {
  if (!existsSync(expandTilde(`${reqDir}/${file}`))) {
    return undefined;
  }
  return parseAutoplanVerdict(readText(`${reqDir}/${file}`));
}

function main(): void {
  const phase = process.argv[2] ?? "";
  const slug = process.argv[3] ?? "";
  const req = process.argv[4] ?? "";
  const json = process.argv.includes("--json");

  let reqDir: string;
  try {
    reqDir = requirementDir(slug, req);
  } catch (e) {
    if (json) {
      process.stdout.write(JSON.stringify({ verdict: "ERROR", error: { code: "invalid-requirement" } }));
    } else {
      process.stderr.write(`phase-gate: ${(e as Error).message}\n`);
    }
    process.exit(2);
  }

  if (phase === "scenarios") {
    // 选权威源:autoplan.md 在就用它(已汇总 plan-review),否则退 plan-review.md。两者皆无 → 未审。
    const apV = reviewVerdict(reqDir, "autoplan.md");
    const prV = reviewVerdict(reqDir, "plan-review.md");
    const src = apV !== undefined ? "autoplan.md" : prV !== undefined ? "plan-review.md" : null;
    const v = apV !== undefined ? apV : prV !== undefined ? prV : null;

    if (src === null) {
      // 没有任何根本审 → 未审,拦(exit 1)
      const reason = "not reviewed — run /autoplan (or /plan-review) first";
      process.stdout.write(json ? JSON.stringify({ verdict: "FAIL", reason }) : reason);
      process.exit(1);
    }
    if (v === null) {
      // 评审文件在,但缺顶格 Verdict → 产物损坏(exit 2,区别于"未过")
      const reason = `review file "${src}" is missing its Verdict line`;
      process.stdout.write(json ? JSON.stringify({ verdict: "ERROR", reason }) : reason);
      process.exit(2);
    }
    const ok = v === "PASS" || v === "PASS_WITH_CONCERNS";
    if (json) {
      process.stdout.write(JSON.stringify({ verdict: ok ? "PASS" : "FAIL", reason: ok ? null : `${src} verdict is ${v}` }));
    } else if (!ok) {
      process.stdout.write(`review has not passed (${src} = ${v})`);
    }
    process.exit(ok ? 0 : 1);
  }

  process.stderr.write(`phase-gate: unknown phase "${phase}" (scenarios)\n`);
  process.exit(2);
}

if (import.meta.main) { main(); }
