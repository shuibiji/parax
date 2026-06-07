// sf-gate.ts — bin 命令(P1 脊柱):跑某阶段门禁 → 退出码(SC-3/SC-9/SC-18)。
// 用法:bun sf-gate.ts <phase> <docPath> [--code] [--json]   phase ∈ case-review|implement|review|reflect
// 消费方契约(退出码,GAP1 不变):exit 0 = PASS;exit 1 = FAIL;exit 2 = 路径读不了。
// 输出双通道(GAP1 Phase 1):
//   - 不带 --json:同今天(FAIL 时 stdout 打人类 prompt),逐字节兼容。
//   - 带 --json:stdout 吐稳定 JSON 上下文(JSON-only)、人类 prompt 改走 stderr;退出码不变。
//     exit 2 且带 --json → stdout 吐最小错误 JSON {"verdict":"ERROR","error":{"code":"doc-unreadable"}}。
// 机制对标 Terraform plan -detailed-exitcode + -json / Git --porcelain(退出码判决 + opt-in 机器格式 + 流分离)。
// 门禁判据内联(单消费者);段名解析复用 lib/contracts.presentSections,gate 不扫文件系统(只读已加载文本)。
import { type GateVerdict, failPrompt, type FailReason, presentSections, parseDesignHeader, STATUS_VALUES, type DesignHeader } from "../lib/contracts.ts";
import { readFileSync } from "node:fs";

export interface GateResult {
  verdict: GateVerdict;
  prompt?: string; // 仅 FAIL 时给"先运行哪个 skill"
}

/** GAP1 SC-2:--json 下吐给下游的稳定上下文。字段名 camelCase(对齐 sf-detect 家法)。 */
export interface GateContext {
  verdict: GateVerdict;          // PASS|FAIL(全大写,= GATE_VERDICTS)
  sections: string[];            // 在场段的小写-连字符 id(approach-assessment/scenarios/…)
  scenariosFile: string | null;  // 从 ## Scenarios 指针读,缺则 null(SC-4/SC-5)
  tasksSource: string | null;    // Phase 1 恒 null;Phase 2 由 autoplan 补指针后填
  warnings: string[];            // 非致命:如段头在但指针缺(SC-5)
}

/** SC-9:门禁 verdict → 进程退出码。PASS=0(继续),FAIL=1(缺前置/硬阻断)。内联自原 exit.ts(单消费者)。 */
export function verdictToExit(verdict: GateVerdict): number {
  return verdict === "PASS" ? 0 : 1;
}

const PASS: GateResult = { verdict: "PASS" };
function fail(reason: FailReason): GateResult {
  return { verdict: "FAIL", prompt: failPrompt(reason) };
}

// ── 门禁判据:唯一真相 = YAML header 的 status 单调序 ──────────────────
// status 生命周期单调序(planning→reviewed→scenarios-ready→implemented→review-passed→done)。
// 每个门禁的前置条件 = "前一阶段已完成",等价于 status 达到该阶段的完成档位。
// 关键:门禁判据从不读 verdicts——verdicts 是元信息,不是闸门。
// 历史:曾有一套 section-presence 判据(runGate/caseReviewGate…)作无头文档回退;
// header schema 全面落地后已退役(header 强制),只保留 status 单源。
const STATUS_LIST = STATUS_VALUES as readonly string[];
const R_REVIEWED = STATUS_LIST.indexOf("reviewed");
const R_SCENARIOS = STATUS_LIST.indexOf("scenarios-ready");
const R_IMPLEMENTED = STATUS_LIST.indexOf("implemented");
const R_REVIEW_PASSED = STATUS_LIST.indexOf("review-passed");

/** header 模式:用 status 单调序复刻 section 模式的同一前置条件。
 *  parseDesignHeader 已校验 status ∈ STATUS_VALUES(非法→返回 null,走 section 回退),故此处 rank≥0。 */
export function headerGate(phase: string, header: DesignHeader, code: boolean): GateResult {
  const rank = STATUS_LIST.indexOf(header.status);
  switch (phase) {
    case "case-review":
      return rank >= R_REVIEWED ? PASS : fail("approach-assessment");
    case "implement":
      if (rank < R_REVIEWED) return fail("approach-assessment");
      // 代码型需场景就绪 = status 达 scenarios-ready(case-review 完成时盖)。
      // 单源:只认 status,不掺 artifacts 指针(光有指针 ≠ case-review 已验场景)。
      if (code && rank < R_SCENARIOS) return fail("scenarios");
      return PASS;
    case "review":
      return rank >= R_IMPLEMENTED ? PASS : fail("implementation-notes");
    case "reflect":
      if (code) return rank >= R_REVIEW_PASSED ? PASS : fail("code-review");
      return rank >= R_REVIEWED ? PASS : fail("approach-assessment");
    default:
      throw new RangeError(`sf-gate: unknown phase "${phase}" (case-review|implement|review|reflect)`);
  }
}

/** 单源判据入口:有头→headerGate(权威);无头→直接 FAIL(missing-header)。
 *  header 强制(已退役 section 回退)。退出码路径与 --json 路径都走这里,判决永远同源。 */
export function resolveGate(phase: string, doc: string, code: boolean): { result: GateResult; header: DesignHeader | null } {
  const header = parseDesignHeader(doc);
  const result = header ? headerGate(phase, header, code) : fail("missing-header");
  return { result, header };
}

/** GAP1 SC-4/SC-5:从 ## Artifacts 段的 fenced ```json 清单读产物引用(对标 gstack manifest)。
 *  段缺 → null;段在但围栏缺/JSON.parse 失败 → null(调用方据此记 warning)。只读文本,不碰文件系统、不用正则猜格式。 */
export function parseArtifacts(text: string): { scenarios?: string; tasks?: string } | null {
  const lines = text.split(/\r?\n/);
  const idx = lines.findIndex((l) => /^##\s+Artifacts\s*$/.test(l));
  if (idx < 0) return null;
  // 在 ## Artifacts 与下一个 ## 之间找 ```json … ``` 围栏
  let fence: string[] | null = null;
  for (let i = idx + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^##\s/.test(line)) break;                 // 撞到下一段
    if (/^```json\s*$/.test(line.trim())) {
      fence = [];
      for (let j = i + 1; j < lines.length; j++) {
        if ((lines[j] ?? "").trim() === "```") break;
        fence.push(lines[j] ?? "");
      }
      break;
    }
  }
  if (fence === null) return null;
  try {
    const obj = JSON.parse(fence.join("\n")) as Record<string, unknown>;
    return obj && typeof obj === "object" ? (obj as { scenarios?: string; tasks?: string }) : null;
  } catch {
    return null;
  }
}

/** GAP schema 重构:组装 --json 上下文。判决走单源 resolveGate(有头→status 单调序;无头→FAIL missing-header)。产物引用取 header.artifacts,逐字段回退到 ## Artifacts JSON 清单(兼容旧 GAP1 格式)。 */
export function buildContext(phase: string, doc: string, code: boolean): GateContext {
  const sections = presentSections(doc);
  const warnings: string[] = [];

  // 门禁判决:单源(与退出码路径同源)。无头 → FAIL(missing-header),记一条说明性 warning。
  const { result, header } = resolveGate(phase, doc, code);
  const verdict: GateVerdict = result.verdict;
  if (!header) {
    warnings.push("design doc has no YAML frontmatter header — header is required, gate FAILs");
  }

  // 产物引用:有头才解析。优先 header.artifacts,逐字段回退到 GAP1 parseArtifacts(codex 回弹)。
  let scenariosFile: string | null = null;
  let tasksSource: string | null = null;
  if (header) {
    const artifactsFromBody = parseArtifacts(doc);
    scenariosFile = header.artifacts.scenarios ?? (artifactsFromBody?.scenarios ?? null);
    tasksSource = header.artifacts.tasks ?? (artifactsFromBody?.tasks ?? null);
  }

  return { verdict, sections, scenariosFile, tasksSource, warnings };
}

function main(): void {
  const phase = process.argv[2] ?? "";
  const docPath = process.argv[3] ?? "";
  const code = process.argv.includes("--code");
  const json = process.argv.includes("--json");

  // 读文档:失败 → exit 2。带 --json 时 stdout 吐错误 JSON(SC-3),否则同今天的 stderr 报错(SC-1 兼容)。
  let doc: string;
  try {
    doc = readFileSync(docPath, "utf8");
  } catch {
    if (json) process.stdout.write(JSON.stringify({ verdict: "ERROR", error: { code: "doc-unreadable" } }));
    else process.stderr.write(`sf-gate: cannot read "${docPath}"\n`);
    process.exit(2);
  }

  const { result } = resolveGate(phase, doc, code); // 单源:与 --json 路径同一判据
  if (json) {
    const ctx = buildContext(phase, doc, code);
    process.stdout.write(JSON.stringify(ctx)); // JSON-only 进 stdout
    if (ctx.verdict === "FAIL" && result.prompt) process.stderr.write(result.prompt); // 人类 prompt 改走 stderr
    process.exit(verdictToExit(ctx.verdict)); // codex 回弹:exit 码必须与 JSON verdict 同源
  } else if (result.verdict === "FAIL" && result.prompt) {
    process.stdout.write(result.prompt); // 今天的行为:prompt 在 stdout
  }
  process.exit(verdictToExit(result.verdict));
}

if (import.meta.main) main();
