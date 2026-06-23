#!/usr/bin/env bun
/**
 * @fileoverview scenarios skill 的命令入口:scenarios.md 结构校验 + 覆盖对账(多命令分发)。
 * 用法: bun scenarios.ts <cmd> ...
 *   validate <scenarios.md>            → {ok,errors} JSON。非法→exit 1,合法→0,读不了→2
 *   coverage <plan.md> <scenarios.md>  → 前提/红线 vs 场景计数 JSON(给 LLM 当参考,不判)。文件缺→1
 * 纯逻辑内联于此,只做命令分发与 IO。
 */
import { existsSync, readFileSync } from "node:fs";
import { expandTilde, readFileOrExit } from "../lib/fs.ts";



/** 取某 `## ` 段的正文(到下一个 `## ` 或文末);段不存在 → null。 */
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

interface ScenarioBlock {
  title: string;
  body: string;
}

interface CoverageInfo {
  premises: { confirmed: number; revised: number; rejected: number; total: number };
  constraints: number;
  scenarios: { total: number };
}

/** 把文本按 `### ` 标题拆成块。 */
function extractScenarios(text: string): ScenarioBlock[] {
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

/** 校验单个场景块:Given/When/Then 三件齐全(锚行首/忽略大小写) + Then 必须可验证(非黑名单:works/正确/成功/正常/适当等)。 */
function validateScenario(block: ScenarioBlock): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const lines = block.body.split("\n");
  // 行首锚定:否则 Given/When 行内引用到 "Then" 一词(如数据列名)会骗过"缺 Then"检查
  if (!lines.some((l) => /^\s*Given\b/i.test(l))) {
    errors.push(`${block.title}: missing Given`);
  }
  if (!lines.some((l) => /^\s*When\b/i.test(l))) {
    errors.push(`${block.title}: missing When`);
  }
  const thenIdx = lines.findIndex((l) => /^\s*Then\b/i.test(l));
  if (thenIdx === -1) {
    errors.push(`${block.title}: missing Then`);
  }
  const thenClause = thenIdx === -1 ? [] : lines.slice(thenIdx);
  // 黑名单(非穷举——A1 已诚实说明):只拦常见模糊词,溜过的不等于可验证。
  // 中文词不用 \b(ES 规范下 \b 在 CJK 字符不匹配),改用行/词边界。
  const vague = thenClause.filter((l) =>
    /\b(?:works?(?:\s+(correctly|properly|fine|ok|well))|works|correct|successful(?:ly)?|as\s+expected|proper(?:ly)?|should\s+work|be\s+ok|no\s+errors?|passes?)\b/i.test(l)
    || /(正确|成功|正常|适当地?)/.test(l));
  for (const v of vague) {
    errors.push(`${block.title}: Then not verifiable — "${v.trim()}" (use a concrete assertion: e.g. "returns HTTP 401", "throws ValidationError", "emits event X")`);
  }
  return { ok: errors.length === 0, errors };
}

/** 整文件校验:标题行 + 至少一条 `### S<n>` + 每条 Given/When/Then 三件齐全。 */
export function validateScenarioFile(text: string): string[] {
  const errors: string[] = [];
  if (!/^# Scenarios — /.test(text.split("\n")[0] ?? "")) {
    errors.push(`missing or malformed title line — expected "# Scenarios — <plan-id>"`);
  }
  const blocks = extractScenarios(text);
  if (blocks.length === 0) {
    errors.push("no scenario blocks found — write at least one \"### S<n>\" with Given/When/Then");
  }
  for (const block of blocks) {
    const r = validateScenario(block);
    if (!r.ok) {
      errors.push(...r.errors);
    }
  }
  return errors;
}

/** 数给定文本里 confirmed / revised / rejected 的行数(调用方已限定到 ## Premises 段)。 */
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

/** 约束条数:给定文本里每行 `- ` 开头算一条,`- none` 不算(调用方已限定到 ## Constraints 段)。 */
function countConstraints(text: string): number {
  let count = 0;
  for (const line of text.split("\n")) {
    if (/^\s*-\s/.test(line) && !/^\s*-\s*none/i.test(line)) {
      count++;
    }
  }
  return count;
}

/** 全文件场景块总数(不分组,直接数 `### S<n>` 块)。
 *  只排除纯占位块(`S<n>:` 前缀后整段就是 `none`/`(none)`),不能用裸 `/none/i` 子串——
 *  否则 "handle none of the inputs" 这类合法标题会被误排除,导致覆盖计数偏低。 */
function countScenarios(text: string): CoverageInfo["scenarios"] {
  const isPlaceholder = (title: string): boolean =>
    /^\(?none\)?$/i.test(title.replace(/^S\d+\s*:?\s*/i, "").trim());
  return { total: extractScenarios(text).filter((b) => !isPlaceholder(b.title)).length };
}

/** plan.md 前提/约束 vs scenarios.md 场景计数(参考,不判)。
 *  前提/约束只数各自的 ## 段——限定段后,REVIEW REPORT 里的 "confirmed N" 和别段的 `- ` 列表不再被误计。
 *  段缺失(理论上 validate 已挡)→ 当空文本,计 0。 */
export function computeCoverage(planText: string, scenariosText: string): CoverageInfo {
  return {
    premises: countPremises(sectionBody(planText, "## Premises") ?? ""),
    constraints: countConstraints(sectionBody(planText, "## Constraints") ?? ""),
    scenarios: countScenarios(scenariosText),
  };
}

/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "validate": {
      const errors = validateScenarioFile(readFileOrExit(process.argv[3] ?? "", "scenarios validate"));
      process.stdout.write(JSON.stringify({ ok: errors.length === 0, errors }));
      return errors.length === 0 ? 0 : 1;
    }
    case "coverage": {
      const planPath = expandTilde(process.argv[3] ?? "");
      const scenariosPath = expandTilde(process.argv[4] ?? "");
      if (!planPath || !scenariosPath) {
        process.stderr.write("scenarios coverage: usage: scenarios.ts coverage <plan.md> <scenarios.md>\n");
        return 1;
      }
      if (!existsSync(planPath) || !existsSync(scenariosPath)) {
        process.stderr.write("scenarios coverage: file not found\n");
        return 1;
      }
      const result = computeCoverage(readFileSync(planPath, "utf8"), readFileSync(scenariosPath, "utf8"));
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
