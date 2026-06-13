// sf-scenarios-validate.ts — 校验需求级 scenarios.md 结构(门禁式)。
// 用法:bun sf-scenarios-validate.ts <scenarios.md 路径>
// 消费方契约:stdout = {ok, errors[]} JSON;非法 → exit 1,合法 → exit 0;路径读不了 → exit 2。
// 结构契约:
//   ① 标题行 `# Scenarios — <req-id>`
//   ② 四个 ## 段:Happy Path / Boundary / Failure / Invalid Input,全部必在场
//      (无场景的段标题保留,下面写 "none")
//   ③ 每段下的 ### S<n>: 块各含 Given/When/Then 三件套
//   ④ 文件末行可选 `Reviewed-by: codex|claude-fallback`
import { basename } from "node:path";
import { readFileOrExit } from "../lib/store.ts";

/** 四个必须的 ## 分组段名。 */
export const REQUIRED_SECTIONS = ["## Happy Path", "## Boundary", "## Failure", "## Invalid Input"] as const;

export interface ScenarioBlock {
  title: string;
  body: string;
}

/** 把文本按 `### ` 标题拆成块。 */
export function extractScenarios(text: string): ScenarioBlock[] {
  const lines = text.split("\n");
  const blocks: ScenarioBlock[] = [];
  let cur: { title: string; body: string[] } | null = null;
  const flush = () => {
    if (cur) { blocks.push({ title: cur.title, body: cur.body.join("\n") }); }
  };
  for (const line of lines) {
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
  if (!/\bGiven\b/.test(block.body)) { errors.push(`${block.title}: missing Given`); }
  if (!/\bWhen\b/.test(block.body)) { errors.push(`${block.title}: missing When`); }
  if (!/\bThen\b/.test(block.body)) { errors.push(`${block.title}: missing Then`); }
  return { ok: errors.length === 0, errors };
}

/** 取某个 `## ` 段下面的正文(到下一个 `## ` 或文末)。 */
function sectionBody(text: string, header: string): string | null {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === header);
  if (start < 0) { return null; }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##\s/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

/** 纯逻辑:整文件校验。 */
export function validateScenarioFile(text: string, filename: string): string[] {
  const errors: string[] = [];

  // ① 标题行
  if (!/^# Scenarios — /.test(text.split("\n")[0] ?? "")) {
    errors.push(`missing or malformed title line — expected "# Scenarios — <req-id>"`);
  }

  // ② 四个 ## 段全必在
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
    // "none" 合法(该段确实没有场景);其他情况必须有三件套块
    if (trimmed.toLowerCase() === "none") { continue; }
    const blocks = extractScenarios(trimmed);
    if (blocks.length === 0) {
      errors.push(`section "${sec}" has no "### S<n>" scenario blocks — write one or "none"`);
    }
    for (const block of blocks) {
      const r = validateScenario(block);
      if (!r.ok) { errors.push(...r.errors); }
    }
  }

  return errors;
}

function main(): void {
  const path = process.argv[2] ?? "";
  const text = readFileOrExit(path, "sf-scenarios-validate");
  const errors = validateScenarioFile(text, basename(path));
  const ok = errors.length === 0;
  process.stdout.write(JSON.stringify({ ok, errors }));
  process.exit(ok ? 0 : 1);
}

if (import.meta.main) { main(); }
