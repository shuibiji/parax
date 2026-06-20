/**
 * @fileoverview 流水线某阶段的前置门禁:读 reviews.jsonl → 判 PASS/FAIL → 退出码。
 * 用法:bun phase-gate.ts <phase> <slug> <plan-id> [--json]
 *      phase ∈ scenarios | implement (计划级;其余门禁在 skill Step 0 自己判,不调此脚本)。
 * 放行条件:reviews.jsonl 中有 plan-review 最新一条 status=clean。
 * autoplan 不作为机器判决 type;它批准后写 plan-review/eng-review 子记录 via="autoplan"。
 * eng-review 是技术补充,不单独开门。
 * 退出码契约:0 = PASS;1 = FAIL(未审/未过/无 reviews.jsonl);2 = 产物损坏(IO 错误)/参数非法。
 */
import { existsSync } from "node:fs";
import { planDir, projectDir } from "../lib/paths.ts";
import { expandTilde, readText } from "../lib/fs.ts";

/** plan-id = USER-BRANCH-YYYYMMDD-HHMMSS;返回 BRANCH 段。 */
function extractBranch(planId: string): string {
  let withoutSuffix = planId.slice(0, -15); // 去掉 YYYYMMDD-HHMMSS
  while (withoutSuffix.endsWith("-")) { withoutSuffix = withoutSuffix.slice(0, -1); }
  const firstDash = withoutSuffix.indexOf("-");
  return firstDash === -1 ? withoutSuffix : withoutSuffix.slice(firstDash + 1);
}

export const GATE_VERDICTS = ["PASS", "FAIL"] as const;
export type GateVerdict = (typeof GATE_VERDICTS)[number];

export function verdictToExit(verdict: GateVerdict): number {
  return verdict === "PASS" ? 0 : 1;
}

interface Decision {
  type: string;
  status: string;
  ts: string;
}

/** 从 reviews.jsonl 读判决状态(纯函数,可注入 jsonlText 供测试)。 */
function readDecisions(jsonlText: string): Decision[] {
  if (!jsonlText.trim()) {
    return [];
  }
  const result: Decision[] = [];
  for (const line of jsonlText.trim().split("\n")) {
    try {
      const d = JSON.parse(line) as Record<string, unknown>;
      if (typeof d.type === "string" && typeof d.status === "string" && typeof d.ts === "string") {
        result.push({ type: d.type, status: d.status, ts: d.ts });
      }
    } catch {
      // 坏行跳过
    }
  }
  return result;
}

/** 取指定 type 的最新判决。 */
function latestDecision(decisions: Decision[], type: string): Decision | undefined {
  const filtered = decisions.filter((d) => d.type === type);
  if (filtered.length === 0) {
    return undefined;
  }
  return filtered.reduce((a, b) => (a.ts > b.ts ? a : b));
}

function main(): void {
  // 先剥标志,再取位置参:防止 --json 出现在位置参之前时拆乱 argv[2-4]
  const args = process.argv.slice(2).filter((a) => a !== "--json");
  const json = process.argv.includes("--json");
  const phase = args[0] ?? "";
  const slug = args[1] ?? "";
  const planId = args[2] ?? "";

  let planDirPath: string;
  try {
    planDirPath = planDir(slug, planId);
  } catch (e) {
    if (json) {
      process.stdout.write(JSON.stringify({ verdict: "ERROR", reason: (e as Error).message }));
    } else {
      process.stderr.write(`phase-gate: ${(e as Error).message}\n`);
    }
    process.exit(2);
  }

  if (phase === "scenarios" || phase === "implement") {
    // 确认计划夹确实存在(plan-id 格式合法不代表夹还在)
    if (!existsSync(expandTilde(planDirPath))) {
      const reason = `plan folder not found: ${planDirPath} — the plan-id is valid but the folder is missing`;
      process.stdout.write(json ? JSON.stringify({ verdict: "ERROR", reason }) : reason);
      process.exit(2);
    }
    const branch = extractBranch(planId);
    const jsonlPath = `${expandTilde(projectDir(slug))}/${branch}-reviews.jsonl`;
    if (!existsSync(jsonlPath)) {
      const reason = "not reviewed — run /autoplan (or /plan-review) first";
      process.stdout.write(json ? JSON.stringify({ verdict: "FAIL", reason }) : reason);
      process.exit(1);
    }
    let decisions: Decision[];
    try {
      decisions = readDecisions(readText(jsonlPath));
    } catch (e) {
      const reason = `cannot read reviews.jsonl: ${(e as Error).message}`;
      process.stdout.write(json ? JSON.stringify({ verdict: "ERROR", reason }) : reason);
      process.exit(2);
    }
    // 与 /autoplan 对齐:autoplan 只在批准后写子评审记录,门禁只读 plan-review。
    const chosen = latestDecision(decisions, "plan-review");
    if (!chosen) {
      const reason = "no plan-review decision found — run /autoplan (or /plan-review) first";
      process.stdout.write(json ? JSON.stringify({ verdict: "FAIL", reason }) : reason);
      process.exit(1);
    }
    const ok = chosen.status === "clean";
    if (json) {
      process.stdout.write(JSON.stringify({
        verdict: ok ? "PASS" : "FAIL",
        reason: ok ? null : `${chosen.type} decision is ${chosen.status}`,
      }));
    } else {
      process.stdout.write(ok ? "PASS" : `review has not passed (${chosen.type} = ${chosen.status})`);
    }
    process.exit(ok ? 0 : 1);
  }

  process.stderr.write(`phase-gate: unknown phase "${phase}" (scenarios | implement)\n`);
  process.exit(2);
}

if (import.meta.main) {
  main();
}
