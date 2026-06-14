/**
 * @fileoverview 流水线某阶段的前置门禁:读需求夹产物 → 判 PASS/FAIL → 退出码。
 * 用法:bun sf-phase-gate.ts <phase> <slug> <req> [--json]
 *      phase ∈ scenarios (需求级;其余门禁在 skill Step 0 自己判,不调此脚本)。
 * 退出码契约:0 = PASS;1 = FAIL;2 = 产物读不了。
 */
import { existsSync } from "node:fs";
export const GATE_VERDICTS = ["PASS", "FAIL"] as const;
export type GateVerdict = (typeof GATE_VERDICTS)[number];
import { requirementDir } from "../lib/requirement.ts";
import { readText, expandTilde } from "../lib/store.ts";
import { parseAutoplanVerdict } from "../lib/machine-lines.ts";

export function verdictToExit(verdict: GateVerdict): number {
  return verdict === "PASS" ? 0 : 1;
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
      process.stderr.write(`sf-phase-gate: ${(e as Error).message}\n`);
    }
    process.exit(2);
  }

  if (phase === "scenarios") {
    // 需求级门禁:autoplan.md 的 Verdict 必须 PASS/PASS_WITH_CONCERNS
    const apFile = expandTilde(`${reqDir}/autoplan.md`);
    const v = existsSync(apFile) ? parseAutoplanVerdict(readText(`${reqDir}/autoplan.md`)) : null;
    const ok = v === "PASS" || v === "PASS_WITH_CONCERNS";
    if (json) {
      process.stdout.write(JSON.stringify({
        verdict: ok ? "PASS" : "FAIL",
        reason: ok ? null : `autoplan verdict is ${v ?? "missing"}`,
      }));
    } else if (!ok) {
      process.stdout.write("review has not passed — run /autoplan first");
    }
    process.exit(ok ? 0 : 1);
  }

  process.stderr.write(`sf-phase-gate: unknown phase "${phase}" (scenarios)\n`);
  process.exit(2);
}

if (import.meta.main) { main(); }
