/**
 * @fileoverview scenarios skill 的入口:scenarios.md 结构校验 + 覆盖对账(多命令分发)。
 * 用法: bun scenarios.ts <cmd> ...
 *   validate <scenarios.md>            → {ok,errors} JSON。非法→exit 1,合法→0,读不了→2
 *   coverage <plan.md> <scenarios.md>  → 前提/红线 vs 场景计数 JSON(给 LLM 当参考,不判 PASS/FAIL)。文件缺→1
 * 都是搞 scenarios.md 这个产物的活,归此处。
 */
import { existsSync, readFileSync } from "node:fs";
import { readFileOrExit } from "../lib/store.ts";

// ── 类型 ────────────────────────────────────────────────────────────────
export interface ScenarioBlock {
  title: string;
  body: string;
}

interface CoverageInfo {
  premises: { confirmed: number; revised: number; rejected: number; total: number };
  constraints: number;
  scenarios: { happyPath: number; boundary: number; failure: number; invalidInput: number; total: number };
}

// ── validate:scenarios.md 结构(标题 + 四段 + GWT 三件套)─────────────────────
/** 四个必须的 ## 分组段名(无场景的段保留标题,下面写 "none")。 */
export const REQUIRED_SECTIONS = ["## Happy Path", "## Boundary", "## Failure", "## Invalid Input"] as const;

/** 把文本按 `### ` 标题拆成块。 */
export function extractScenarios(text: string): ScenarioBlock[] {
  const blocks: ScenarioBlock[] = [];
  let cur: { title: string; body: string[] } | null = null;
  const flush = (): void => {
    if (cur) {
      blocks.push({ title: cur.title, body: cur.body.join("\n") });
    }
  };
  for (const line of text.split("\n")) {
    if (/^###\s/.test(line)) {
      flush();
      cur = { title: line.replace(/^###\s+/, "").trim(), body: [] };
    } else if (cur) {
      cur.body.push(line);
    }
  }
  flush();
  return blocks;
}

/** 校验单个场景块:Given/When/Then 三件齐全。 */
export function validateScenario(block: ScenarioBlock): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!/\bGiven\b/.test(block.body)) {
    errors.push(`${block.title}: missing Given`);
  }
  if (!/\bWhen\b/.test(block.body)) {
    errors.push(`${block.title}: missing When`);
  }
  if (!/\bThen\b/.test(block.body)) {
    errors.push(`${block.title}: missing Then`);
  }
  return { ok: errors.length === 0, errors };
}

/** 纯逻辑:整文件校验(标题行 + 四段必在 + 每段块的 GWT)。 */
export function validateScenarioFile(text: string): string[] {
  const errors: string[] = [];
  if (!/^# Scenarios — /.test(text.split("\n")[0] ?? "")) {
    errors.push(`missing or malformed title line — expected "# Scenarios — <req-id>"`);
  }
  for (const sec of REQUIRED_SECTIONS) {
    const body = sectionBody(text, sec);
    if (body === null) {
      errors.push(`missing required section "${sec}"`);
      continue;
    }
    const trimmed = body.trim();
    if (trimmed.length === 0) {
      errors.push(`section "${sec}" is empty — write at least one "### S<n>" block or "none"`);
      continue;
    }
    if (trimmed.toLowerCase() === "none") {
      continue; // "none" 合法(该段确实没场景)
    }
    const blocks = extractScenarios(trimmed);
    if (blocks.length === 0) {
      errors.push(`section "${sec}" has no "### S<n>" scenario blocks — write one or "none"`);
    }
    for (const block of blocks) {
      const r = validateScenario(block);
      if (!r.ok) {
        errors.push(...r.errors);
      }
    }
  }
  return errors;
}

/** 取某个 `## ` 段下面的正文(到下一个 `## ` 或文末)。段不存在 → null。 */
function sectionBody(text: string, header: string): string | null {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === header);
  if (start < 0) {
    return null;
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##\s/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

// ── coverage:plan.md 的前提/红线 vs scenarios.md 的场景计数(参考,不判)──────────
/** 从 plan.md 的 Premises 数 ✅confirmed / ⚠️revised / ❌rejected。 */
function countPremises(text: string): CoverageInfo["premises"] {
  let confirmed = 0, revised = 0, rejected = 0;
  for (const line of text.split("\n")) {
    if (/\bconfirmed\b/i.test(line)) {
      confirmed++;
    } else if (/\brevised\b/i.test(line)) {
      revised++;
    } else if (/\brejected\b/i.test(line)) {
      rejected++;
    }
  }
  return { confirmed, revised, rejected, total: confirmed + revised + rejected };
}

/** 约束条数(每行 `- ` 开头算一条,`- none` 不算)。 */
function countConstraints(text: string): number {
  let count = 0;
  for (const line of text.split("\n")) {
    if (/^\s*-\s/.test(line) && !/^\s*-\s*none/i.test(line)) {
      count++;
    }
  }
  return count;
}

/** 取某 ## 段下面的 `### S<n>:` 场景块数。 */
function countInSection(text: string, header: string): number {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === header);
  if (start < 0) {
    return 0;
  }
  let count = 0;
  for (let i = start + 1; i < lines.length; i++) {
    const t = lines[i]!.trim();
    if (/^##\s/.test(t)) {
      break; // 到了下一个段
    }
    if (/^###\s+S\d+:/.test(t) && !/none/i.test(t)) {
      count++;
    }
  }
  return count;
}

/** 四段各自的场景块数 + 总数。 */
function countScenarios(text: string): CoverageInfo["scenarios"] {
  const happyPath = countInSection(text, "## Happy Path");
  const boundary = countInSection(text, "## Boundary");
  const failure = countInSection(text, "## Failure");
  const invalidInput = countInSection(text, "## Invalid Input");
  return { happyPath, boundary, failure, invalidInput, total: happyPath + boundary + failure + invalidInput };
}

// ── 分发 ────────────────────────────────────────────────────────────────
/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "validate": {
      const errors = validateScenarioFile(readFileOrExit(process.argv[3] ?? "", "scenarios validate"));
      process.stdout.write(JSON.stringify({ ok: errors.length === 0, errors }));
      return errors.length === 0 ? 0 : 1;
    }
    case "coverage": {
      const planPath = process.argv[3] ?? "";
      const scenariosPath = process.argv[4] ?? "";
      if (!planPath || !scenariosPath) {
        process.stderr.write("scenarios coverage: usage: scenarios.ts coverage <plan.md> <scenarios.md>\n");
        return 1;
      }
      if (!existsSync(planPath) || !existsSync(scenariosPath)) {
        process.stderr.write("scenarios coverage: file not found\n");
        return 1;
      }
      const planText = readFileSync(planPath, "utf8");
      const scenariosText = readFileSync(scenariosPath, "utf8");
      const result: CoverageInfo = {
        premises: countPremises(planText),
        constraints: countConstraints(planText),
        scenarios: countScenarios(scenariosText),
      };
      process.stdout.write(JSON.stringify(result));
      return 0;
    }
    default: {
      process.stderr.write(`scenarios: unknown subcommand "${cmd}" (validate|coverage)\n`);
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
