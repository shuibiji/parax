/**
 * @fileoverview scenarios.md 的纯逻辑:结构校验(标题 + 四段 + GWT 三件套)+ 覆盖计数。
 * 覆盖计数仅供 LLM 参考,不判 PASS/FAIL。
 */
import { sectionBody } from "./markdown.ts";

export interface ScenarioBlock {
  title: string;
  body: string;
}

export interface CoverageInfo {
  premises: { confirmed: number; revised: number; rejected: number; total: number };
  constraints: number;
  scenarios: { happyPath: number; boundary: number; failure: number; invalidInput: number; total: number };
}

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

/** 整文件校验:标题行 + 四段必在 + 每段块的 GWT。 */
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
      continue;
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

/** 从 plan.md 的 Premises 数 confirmed / revised / rejected。 */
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
      break;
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

/** plan.md 前提/约束 vs scenarios.md 场景计数(参考,不判)。 */
export function computeCoverage(planText: string, scenariosText: string): CoverageInfo {
  return {
    premises: countPremises(planText),
    constraints: countConstraints(planText),
    scenarios: countScenarios(scenariosText),
  };
}
