// sf-phase-gate.ts — 流水线某阶段的前置门禁:读 plan-tasks 总台账 → 判 PASS/FAIL → 退出码。
// 用法:bun sf-phase-gate.ts <phase> <slug> <id> [--code] [--json]   phase ∈ case-review|implement|review|reflect
// 退出码契约:0 = PASS;1 = FAIL;2 = 台账读不了 / initiative 不存在。
// 输出双通道:
//   - 不带 --json:FAIL 时把人类提示打到 stdout。
//   - 带 --json:stdout 只吐稳定 JSON 上下文,人类提示改走 stderr;退出码不变;
//     台账读不了 → {"verdict":"ERROR","error":{"code":"ledger-unreadable"}};
//     行不存在 → {"verdict":"ERROR","error":{"code":"initiative-not-found"}}。
// 判据唯一真相 = 台账行:status 单调档 + 上一阶段产物存在(双校验),映射表在 lib/plan-tasks.phaseRequirement。
import { existsSync } from "node:fs";
import { type GateVerdict } from "../lib/sections.ts";
import { planTasksPath, projectDir } from "../lib/paths.ts";
import { readText, expandTilde } from "../lib/store.ts";
import { parseJsonlLines } from "../lib/jsonl.ts";
import {
  phaseRequirement, gateVerdict, deriveCode,
  type PlanTask, type ArtifactKey,
} from "../lib/plan-tasks.ts";

export interface GateResult {
  verdict: GateVerdict;
  prompt?: string; // 仅 FAIL 时给"该先运行哪个 skill"的人类提示
}

/** --json 下吐给下游的稳定上下文。字段名用 camelCase。 */
export interface GateContext {
  verdict: GateVerdict;                              // PASS | FAIL
  status: string;                                    // 台账行当前进度档
  track: string;                                     // 推导后的工作轨道(code|non-code)
  artifacts: Partial<Record<ArtifactKey, string>>;   // 台账行的产物指针(下游直接取,如 implement 取 scenarios)
  reason: string | null;                             // FAIL 的机器可读原因;PASS 为 null
}

/**
 * 门禁判决:进程退出码。
 * @returns PASS → 0(继续);FAIL → 1(缺前置 / 硬阻断)。
 */
export function verdictToExit(verdict: GateVerdict): number {
  return verdict === "PASS" ? 0 : 1;
}

/** phase(+code-ness) → FAIL 时"该先运行哪个 skill"的提示。 */
function failPrompt(phase: string, code: boolean): string {
  switch (phase) {
    case "case-review":
      return "设计未过评审,请先 /autoplan";
    case "implement":
      return code ? "缺场景,请先 /autoplan(其派发 case-review 产场景)" : "设计未过评审,请先 /autoplan";
    case "review":
      return "实现未收尾(implement 产物缺位),请先 /implement";
    case "reflect":
      return "评审未收尾(review 产物缺位),请先 /review";
    default:
      return `未知 phase "${phase}"`;
  }
}

/**
 * 门禁判据的唯一入口(纯逻辑,fs 注入):在台账行集合上判某 initiative 的 phase 门禁。
 * 退出码路径和 --json 路径都经此,二者判决永远同源。
 * @param rows 台账全部行(已解析)
 * @param phase 门禁阶段
 * @param id initiative 主键
 * @param codeFlag CLI 是否传了 --code(显式 override;否则用台账行 track,缺省 code)
 * @param fileExists 产物存在性判定(注入,便于测试 + 由 main 传入真实 fs)
 * @returns row=null 表示 initiative 不存在(调用方按 exit 2 处理);未知 phase 抛 RangeError
 */
export function resolveGate(
  rows: PlanTask[],
  phase: string,
  id: string,
  codeFlag: boolean,
  fileExists: (path: string) => boolean,
): { result: GateResult; row: PlanTask | null; code: boolean; reason: string | null } {
  const row = rows.find((r) => r.id === id) ?? null;
  if (!row) {
    return { result: { verdict: "FAIL" }, row: null, code: codeFlag, reason: "initiative not found" };
  }
  const code = deriveCode(row.track, codeFlag);
  const req = phaseRequirement(phase, code); // 未知 phase 在此抛 RangeError
  const v = gateVerdict(row, req.minStatus, req.artifactKey, fileExists);
  const result: GateResult = v.ok
    ? { verdict: "PASS" }
    : { verdict: "FAIL", prompt: failPrompt(phase, code) };
  return { result, row, code, reason: v.reason ?? null };
}

/** 组装 --json 上下文:判决与退出码同源(同一 resolveGate 结果)。 */
export function buildContext(
  resolved: { result: GateResult; row: PlanTask; code: boolean; reason: string | null },
): GateContext {
  return {
    verdict: resolved.result.verdict,
    status: resolved.row.status,
    track: resolved.code ? "code" : "non-code",
    artifacts: resolved.row.artifacts,
    reason: resolved.result.verdict === "FAIL" ? resolved.reason : null,
  };
}

/** 错误出口:按是否 --json 选通道,exit 2(不返回)。 */
function dieUnreadable(json: boolean, code: "ledger-unreadable" | "initiative-not-found", detail: string): never {
  if (json) {
    process.stdout.write(JSON.stringify({ verdict: "ERROR", error: { code } }));
  } else {
    process.stderr.write(`sf-phase-gate: ${detail}\n`);
  }
  process.exit(2);
}

/** CLI 入口:解析参数 → 读台账 → 判决 → 按是否 --json 选择输出通道 → 退出码。 */
function main(): void {
  const phase = process.argv[2] ?? "";
  const slug = process.argv[3] ?? "";
  const id = process.argv[4] ?? "";
  const codeFlag = process.argv.includes("--code");
  const json = process.argv.includes("--json");

  const ledger = expandTilde(planTasksPath(slug));
  if (!existsSync(ledger)) {
    dieUnreadable(json, "ledger-unreadable", `cannot read ledger "${ledger}"`);
  }
  const { records } = parseJsonlLines(readText(planTasksPath(slug)));
  const rows = records as PlanTask[];

  // 产物指针是相对 projects/{slug}/ 的路径,存在性在该根下判
  const fileExists = (p: string): boolean => existsSync(expandTilde(`${projectDir(slug)}/${p}`));

  const resolved = resolveGate(rows, phase, id, codeFlag, fileExists);
  if (!resolved.row) {
    dieUnreadable(json, "initiative-not-found", `initiative "${id}" not found in ${ledger}`);
  }

  if (json) {
    const ctx = buildContext(resolved as { result: GateResult; row: PlanTask; code: boolean; reason: string | null });
    process.stdout.write(JSON.stringify(ctx)); // stdout 只放 JSON
    if (ctx.verdict === "FAIL" && resolved.result.prompt) {
      process.stderr.write(resolved.result.prompt); // 人类提示改走 stderr
    }
    process.exit(verdictToExit(ctx.verdict)); // 退出码必须与 JSON verdict 同源
  }
  if (resolved.result.verdict === "FAIL" && resolved.result.prompt) {
    process.stdout.write(resolved.result.prompt);
  }
  process.exit(verdictToExit(resolved.result.verdict));
}

if (import.meta.main) {
  main();
}
