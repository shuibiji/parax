// sf-phase-gate.ts — 流水线某阶段的前置门禁:读设计文档 → 判 PASS/FAIL → 退出码。
// 用法:bun sf-phase-gate.ts <phase> <docPath> [--code] [--json]   phase ∈ case-review|implement|review|reflect
// 退出码契约:0 = PASS;1 = FAIL;2 = 文档路径读不了。
// 输出双通道:
//   - 不带 --json:FAIL 时把人类提示打到 stdout。
//   - 带 --json:stdout 只吐稳定 JSON 上下文,人类提示改走 stderr;退出码不变;
//     读不了文档时 stdout 吐 {"verdict":"ERROR","error":{"code":"doc-unreadable"}}。
import { type GateVerdict, presentSections } from "../lib/sections.ts";
import { failPrompt, type FailReason } from "../lib/gate-contract.ts";
import { parseDesignHeader, deriveCode, STATUS_VALUES, type DesignHeader } from "../lib/design-header.ts";
import { readFileSync } from "node:fs";

export interface GateResult {
  verdict: GateVerdict;
  prompt?: string; // 仅 FAIL 时给"该先运行哪个 skill"的人类提示
}

/** --json 下吐给下游的稳定上下文。字段名用 camelCase。 */
export interface GateContext {
  verdict: GateVerdict;          // PASS | FAIL
  sections: string[];            // 文档在场段的小写-连字符 id(如 approach-assessment/scenarios)
  scenariosFile: string | null;  // 场景文件路径,无则 null
  tasksSource: string | null;    // 聚合任务文件路径,无则 null
  warnings: string[];            // 非致命提示(如缺头)
}

const PASS: GateResult = { verdict: "PASS" };

/** 构造一个带人类提示的 FAIL 结果。 */
function fail(reason: FailReason): GateResult {
  return { verdict: "FAIL", prompt: failPrompt(reason) };
}

/**
 * 门禁判决:进程退出码。
 * @returns PASS → 0(继续);FAIL → 1(缺前置 / 硬阻断)。
 */
export function verdictToExit(verdict: GateVerdict): number {
  return verdict === "PASS" ? 0 : 1;
}

// 判据唯一真相 = YAML header 的 status。status 是单调生命周期:
// planning → reviewed → scenarios-ready → implemented → review-passed → done。
// 每个门禁的前置条件 = "前一阶段已完成",等价于 status 达到对应档位。判据不读 verdicts(那只是元信息)。
const STATUS_LIST = STATUS_VALUES as readonly string[];
const R_REVIEWED = STATUS_LIST.indexOf("reviewed");
const R_SCENARIOS = STATUS_LIST.indexOf("scenarios-ready");
const R_IMPLEMENTED = STATUS_LIST.indexOf("implemented");
const R_REVIEW_PASSED = STATUS_LIST.indexOf("review-passed");

/**
 * 按 header 的 status 单调序判某阶段门禁。
 * @param phase 门禁阶段(case-review|implement|review|reflect)
 * @param header 已解析、status 已校验合法的设计文档头(故 rank ≥ 0)
 * @param code 是否代码型工作(implement/reflect 的分支条件)
 * @returns 该阶段是否放行;未知 phase 抛 RangeError。
 */
export function headerGate(phase: string, header: DesignHeader, code: boolean): GateResult {
  const rank = STATUS_LIST.indexOf(header.status);
  switch (phase) {
    case "case-review":
      return rank >= R_REVIEWED ? PASS : fail("approach-assessment");
    case "implement":
      if (rank < R_REVIEWED) {
        return fail("approach-assessment");
      }
      // 代码型还需场景就绪:status 须达 scenarios-ready(case-review 完成时盖)。
      if (code && rank < R_SCENARIOS) {
        return fail("scenarios");
      }
      return PASS;
    case "review":
      return rank >= R_IMPLEMENTED ? PASS : fail("implementation-notes");
    case "reflect":
      if (code) {
        return rank >= R_REVIEW_PASSED ? PASS : fail("code-review");
      }
      return rank >= R_REVIEWED ? PASS : fail("approach-assessment");
    default:
      throw new RangeError(`sf-phase-gate: unknown phase "${phase}" (case-review|implement|review|reflect)`);
  }
}

/**
 * 门禁判据的唯一入口:有头按 headerGate 判,无头直接 FAIL(头是强制的)。
 * 退出码路径和 --json 路径都经此,二者判决永远同源。
 * @returns 判决结果 + 解析出的头(无头则 null)。
 */
export function resolveGate(phase: string, doc: string, code: boolean): { result: GateResult; header: DesignHeader | null } {
  const header = parseDesignHeader(doc);
  const result = header ? headerGate(phase, header, code) : fail("missing-header");
  return { result, header };
}

/**
 * 从文档 `## Artifacts` 段的 ```json 围栏读产物引用。只读文本,不碰文件系统、不用正则猜格式。
 * @returns 解析出的产物对象;段缺、围栏缺、或 JSON 解析失败 → null。
 */
export function parseArtifacts(text: string): { scenarios?: string; tasks?: string } | null {
  const lines = text.split(/\r?\n/);
  const idx = lines.findIndex((l) => /^##\s+Artifacts\s*$/.test(l));
  if (idx < 0) {
    return null;
  }
  // 在 ## Artifacts 与下一个 ## 之间找 ```json … ``` 围栏
  let fence: string[] | null = null;
  for (let i = idx + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^##\s/.test(line)) {
      break; // 撞到下一段,没找到围栏
    }
    if (/^```json\s*$/.test(line.trim())) {
      fence = [];
      for (let j = i + 1; j < lines.length; j++) {
        if ((lines[j] ?? "").trim() === "```") {
          break;
        }
        fence.push(lines[j] ?? "");
      }
      break;
    }
  }
  if (fence === null) {
    return null;
  }
  try {
    const obj = JSON.parse(fence.join("\n")) as Record<string, unknown>;
    return obj && typeof obj === "object" ? (obj as { scenarios?: string; tasks?: string }) : null;
  } catch {
    return null;
  }
}

/**
 * 组装 --json 上下文:判决走单源 resolveGate;产物引用优先取 header.artifacts,
 * 逐字段回退到 `## Artifacts` 正文清单。
 */
export function buildContext(phase: string, doc: string, code: boolean): GateContext {
  const sections = presentSections(doc);
  const warnings: string[] = [];

  // 判决:单源(与退出码路径同源)。无头 → FAIL,并记一条说明性 warning。
  const { result, header } = resolveGate(phase, doc, code);
  const verdict: GateVerdict = result.verdict;
  if (!header) {
    warnings.push("design doc has no YAML frontmatter header — header is required, gate FAILs");
  }

  // 产物引用:有头才解析。先取头里的 artifacts,缺的字段回退到正文清单。
  let scenariosFile: string | null = null;
  let tasksSource: string | null = null;
  if (header) {
    const artifactsFromBody = parseArtifacts(doc);
    scenariosFile = header.artifacts.scenarios ?? (artifactsFromBody?.scenarios ?? null);
    tasksSource = header.artifacts["implement-tasks"] ?? (artifactsFromBody?.tasks ?? null);
  }

  return { verdict, sections, scenariosFile, tasksSource, warnings };
}

/** CLI 入口:解析参数 → 读文档 → 判决 → 按是否 --json 选择输出通道 → 退出码。 */
function main(): void {
  const phase = process.argv[2] ?? "";
  const docPath = process.argv[3] ?? "";
  const codeFlag = process.argv.includes("--code");
  const json = process.argv.includes("--json");

  // 读文档失败 → exit 2。带 --json 时错误也吐 JSON,否则走 stderr。
  let doc: string;
  try {
    doc = readFileSync(docPath, "utf8");
  } catch {
    if (json) {
      process.stdout.write(JSON.stringify({ verdict: "ERROR", error: { code: "doc-unreadable" } }));
    } else {
      process.stderr.write(`sf-phase-gate: cannot read "${docPath}"\n`);
    }
    process.exit(2);
  }

  // code-ness 单源:头里的 track 为权威,--code 为显式 override,缺省 fail-safe 取 code。
  const code = deriveCode(parseDesignHeader(doc), codeFlag);

  const { result } = resolveGate(phase, doc, code); // 与 --json 路径同一判据
  if (json) {
    const ctx = buildContext(phase, doc, code);
    process.stdout.write(JSON.stringify(ctx)); // stdout 只放 JSON
    if (ctx.verdict === "FAIL" && result.prompt) {
      process.stderr.write(result.prompt); // 人类提示改走 stderr
    }
    process.exit(verdictToExit(ctx.verdict)); // 退出码必须与 JSON verdict 同源
  } else if (result.verdict === "FAIL" && result.prompt) {
    process.stdout.write(result.prompt);
  }
  process.exit(verdictToExit(result.verdict));
}

if (import.meta.main) {
  main();
}
