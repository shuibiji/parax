// sf-phase-gate.ts — 流水线某阶段的前置门禁:读需求夹台账 + 产物 → 判 PASS/FAIL → 退出码。
// 用法:bun sf-phase-gate.ts <phase> <slug> <req> [task-id] [--code] [--json]
//      phase ∈ split|scenarios|implement|review;req = 需求号(夹名)。
//      split 是需求级门禁(只看 autoplan 判决,不需要 task-id,台账可以还不存在);其余按任务行判。
// 退出码契约:0 = PASS;1 = FAIL;2 = 台账读不了/坏行/任务不存在。
// 输出双通道:
//   - 不带 --json:FAIL 时把人类提示打到 stdout。
//   - 带 --json:stdout 只吐稳定 JSON 上下文,人类提示改走 stderr;退出码不变;
//     台账读不了/坏行 → {"verdict":"ERROR","error":{"code":"ledger-unreadable"}};
//     行不存在 → {"verdict":"ERROR","error":{"code":"task-not-found"}}。
// 判据 = 任务行 status 档 + 约定路径产物/机器行(autoplan Verdict、scenarios/{Tnnn}.md),
// 全部脚本可验,不信 LLM 自报。
import { existsSync } from "node:fs";
// 门禁结局:恰好 PASS/FAIL(枚举无第三值)。判决枚举住唯一消费方家里,不再寄居段名模块。
export const GATE_VERDICTS = ["PASS", "FAIL"] as const;
export type GateVerdict = (typeof GATE_VERDICTS)[number];
import { tasksPath, requirementDir } from "../lib/requirement.ts";
import { readText, expandTilde } from "../lib/store.ts";
import { parseJsonlLines } from "../lib/jsonl.ts";
import { parseAutoplanVerdict } from "../lib/machine-lines.ts";
import { statusRank, deriveCode, type Task } from "../lib/tasks.ts";

/** 门禁判定所需的环境(注入,便于测试 + 由 main 传入真实 fs)。 */
export interface GateEnv {
  autoplanVerdict: string | null;            // autoplan.md 的机器行判决(无文件/无行 → null)
  scenarioExists: (id: string) => boolean;   // scenarios/{Tnnn}.md 是否在场
}

export interface GateResult {
  verdict: GateVerdict;
  prompt?: string; // 仅 FAIL 时给"该先运行哪个 skill"的人类提示
}

/** --json 下吐给下游的稳定上下文。字段名用 camelCase。 */
export interface GateContext {
  verdict: GateVerdict;   // PASS | FAIL
  status: string;         // 任务行当前进度档
  track: string;          // 推导后的工作轨道(code|non-code)
  reason: string | null;  // FAIL 的机器可读原因;PASS 为 null
}

/**
 * 门禁判决:进程退出码。
 * @returns PASS → 0(继续);FAIL → 1(缺前置 / 硬阻断)。
 */
export function verdictToExit(verdict: GateVerdict): number {
  return verdict === "PASS" ? 0 : 1;
}

/** autoplan 判决是否放行(PASS / PASS_WITH_CONCERNS;FAIL 与无判决都不放)。 */
function autoplanOk(v: string | null): boolean {
  return v === "PASS" || v === "PASS_WITH_CONCERNS";
}

/**
 * 门禁判据的唯一入口(纯逻辑,fs 注入):在台账行集合上判某任务的 phase 门禁。
 * 退出码路径和 --json 路径都经此,二者判决永远同源。
 * - scenarios:autoplan 判决放行 + 行未裁撤(场景生成的前置 = 评审收尾)。
 * - implement:code 轨 = scenarios 档已盖 + scenarios/{Tnnn}.md 在场(复式:宣称+物证);
 *             non-code 轨 = 跳过场景档,autoplan 判决放行即可。
 * - review:implement 档已盖(实现开工后才有东西可审)。
 * @returns row=null 表示任务不存在(调用方按 exit 2 处理);未知 phase 抛 RangeError
 */
export function resolveGate(
  rows: Task[],
  phase: string,
  id: string,
  codeFlag: boolean,
  env: GateEnv,
): { result: GateResult; row: Task | null; code: boolean; reason: string | null } {
  const row = rows.find((r) => r.id === id) ?? null;
  if (!row) {
    return { result: { verdict: "FAIL" }, row: null, code: codeFlag, reason: "task not found" };
  }
  const code = deriveCode(row.track, codeFlag);
  const fail = (reason: string, prompt: string): { result: GateResult; row: Task; code: boolean; reason: string } =>
    ({ result: { verdict: "FAIL", prompt }, row, code, reason });
  const pass = { result: { verdict: "PASS" } as GateResult, row, code, reason: null };

  if (row.status === "close") {
    return fail(`task "${id}" is closed`, "task is closed — nothing to work on");
  }
  switch (phase) {
    case "scenarios": {
      if (!autoplanOk(env.autoplanVerdict)) {
        return fail(`autoplan verdict is ${env.autoplanVerdict ?? "missing"}`, "review has not passed — run /autoplan first");
      }
      return pass;
    }
    case "implement": {
      if (!code) {
        if (!autoplanOk(env.autoplanVerdict)) {
          return fail(`autoplan verdict is ${env.autoplanVerdict ?? "missing"}`, "review has not passed — run /autoplan first");
        }
        return pass;
      }
      if (statusRank(row.status) < statusRank("scenarios")) {
        return fail(`status "${row.status}" below required "scenarios"`, "scenarios stage missing — run /scenarios first");
      }
      if (!env.scenarioExists(id)) {
        return fail(`scenario file scenarios/${id}.md not found`, "scenario file missing — run /scenarios first");
      }
      return pass;
    }
    case "review": {
      if (statusRank(row.status) < statusRank("implement")) {
        return fail(`status "${row.status}" below required "implement"`, "implementation not started — run /implement first");
      }
      return pass;
    }
    default:
      throw new RangeError(`unknown phase "${phase}" (scenarios|implement|review)`);
  }
}

/** 组装 --json 上下文:判决与退出码同源(同一 resolveGate 结果)。 */
export function buildContext(
  resolved: { result: GateResult; row: Task; code: boolean; reason: string | null },
): GateContext {
  return {
    verdict: resolved.result.verdict,
    status: resolved.row.status,
    track: resolved.code ? "code" : "non-code",
    reason: resolved.result.verdict === "FAIL" ? resolved.reason : null,
  };
}

/** 错误出口:按是否 --json 选通道,exit 2(不返回)。 */
function dieUnreadable(json: boolean, code: "ledger-unreadable" | "task-not-found", detail: string): never {
  if (json) {
    process.stdout.write(JSON.stringify({ verdict: "ERROR", error: { code } }));
  } else {
    process.stderr.write(`sf-phase-gate: ${detail}\n`);
  }
  process.exit(2);
}

/** CLI 入口:解析参数 → 读台账+产物 → 判决 → 按是否 --json 选择输出通道 → 退出码。 */
function main(): void {
  const phase = process.argv[2] ?? "";
  const slug = process.argv[3] ?? "";
  const req = process.argv[4] ?? "";
  const id = process.argv[5] ?? "";
  const codeFlag = process.argv.includes("--code");
  const json = process.argv.includes("--json");

  let ledgerCanonical: string;
  let reqDir: string;
  try {
    ledgerCanonical = tasksPath(slug, req);
    reqDir = requirementDir(slug, req);
  } catch (e) {
    dieUnreadable(json, "ledger-unreadable", (e as Error).message);
  }

  // split 是需求级门禁:台账尚未出生是常态,只解析 autoplan.md 的判决机器行
  if (phase === "split") {
    const apFile = expandTilde(`${reqDir}/autoplan.md`);
    const v = existsSync(apFile) ? parseAutoplanVerdict(readText(`${reqDir}/autoplan.md`)) : null;
    const ok = v === "PASS" || v === "PASS_WITH_CONCERNS";
    if (json) {
      process.stdout.write(JSON.stringify({ verdict: ok ? "PASS" : "FAIL", reason: ok ? null : `autoplan verdict is ${v ?? "missing"}` }));
    } else if (!ok) {
      process.stdout.write("review has not passed — run /autoplan first");
    }
    process.exit(ok ? 0 : 1);
  }

  const ledger = expandTilde(ledgerCanonical);
  if (!existsSync(ledger)) {
    dieUnreadable(json, "ledger-unreadable", `cannot read ledger "${ledger}"`);
  }
  const { records, warnings } = parseJsonlLines(readText(ledgerCanonical));
  if (warnings.length > 0) {
    // 门禁路径遇坏行硬失败:宁可卡住,不可在不完整的账上误放行
    dieUnreadable(json, "ledger-unreadable", `ledger corrupted: ${warnings.join("; ")}`);
  }
  const rows = records as Task[];

  // 产物按约定路径读:autoplan.md 机器行 + scenarios/{Tnnn}.md 存在性
  const autoplanFile = expandTilde(`${reqDir}/autoplan.md`);
  const env: GateEnv = {
    autoplanVerdict: existsSync(autoplanFile) ? parseAutoplanVerdict(readText(`${reqDir}/autoplan.md`)) : null,
    scenarioExists: (tid) => existsSync(expandTilde(`${reqDir}/scenarios/${tid}.md`)),
  };

  const resolved = resolveGate(rows, phase, id, codeFlag, env);
  if (!resolved.row) {
    dieUnreadable(json, "task-not-found", `task "${id}" not found in ${ledger}`);
  }

  if (json) {
    const ctx = buildContext(resolved as { result: GateResult; row: Task; code: boolean; reason: string | null });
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
