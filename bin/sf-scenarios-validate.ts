// sf-scenarios-validate.ts — 校验任务场景文件结构(门禁式:结构不合格即非零退出)。
// 用法:bun sf-scenarios-validate.ts <scenariosPath>   文件名约定 = {Tnnn}.md(1 任务 1 份)
// 消费方契约:stdout = {ok, errors[]} JSON;非法 → exit 1,合法 → exit 0;路径读不了 → exit 2。
// 结构契约:
//   ① 标题行 `# Tnnn: <task_name>`,Tnnn 必须与文件名一致(防错位粘贴)
//   ② 正文 ≥1 个 `### ` 场景块(Given/When/Then 三件套)或 ≥1 条 `> Covered-by: Txxx` 引用行
//     (共享行为:测试先到先写,后到的任务只写引用,不抄场景)
import { basename } from "node:path";
import { readFileOrExit } from "../lib/store.ts";

export interface ScenarioBlock {
  title: string;
  body: string;
}

/**
 * 把场景文本按 `### ` 标题拆成块。
 * @param text 场景文件全文
 * @returns 场景块数组
 */
export function extractScenarios(text: string): ScenarioBlock[] {
  const lines = text.split("\n");
  const blocks: ScenarioBlock[] = [];
  let cur: { title: string; body: string[] } | null = null;
  const flush = () => {
    if (cur) {
      blocks.push({ title: cur.title, body: cur.body.join("\n") });
    }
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

/**
 * 校验单个场景块的结构:Given/When/Then 三件齐全。
 * @param block 一个场景块
 * @returns ok = 结构合格;errors = 缺失项说明(带块标题)
 */
export function validateScenario(block: ScenarioBlock): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!/\bGiven\b/.test(block.body)) {errors.push(`${block.title}: missing Given`);}
  if (!/\bWhen\b/.test(block.body)) {errors.push(`${block.title}: missing When`);}
  if (!/\bThen\b/.test(block.body)) {errors.push(`${block.title}: missing Then`);}
  return { ok: errors.length === 0, errors };
}

/**
 * 纯逻辑:整文件校验(标题↔文件名一致 + 场景块/引用行二选一打底 + 每块三件套)。
 * @param text 场景文件全文
 * @param filename 文件名(如 T001.md;非约定形文件名时跳过一致性检查)
 * @returns 错误列表(空 = 合法)
 */
export function validateScenarioFile(text: string, filename: string): string[] {
  const errors: string[] = [];

  // ① 标题行与文件名一致(文件名是 Tnnn.md 约定形才比对)
  const titleMatch = text.match(/^# (T\d{3}): \S/m);
  const fileId = filename.match(/^(T\d{3})\.md$/)?.[1] ?? null;
  if (fileId !== null) {
    if (!titleMatch) {
      errors.push(`missing title line "# ${fileId}: <task_name>"`);
    } else if (titleMatch[1] !== fileId) {
      errors.push(`title id ${titleMatch[1]} ≠ filename id ${fileId} (misplaced paste?)`);
    }
  }

  // ② 场景块或引用行至少有一样(空文件 = 没有验收标准,不放行)
  const blocks = extractScenarios(text);
  const coveredBy = text.match(/^> Covered-by: T\d{3}/m) !== null;
  if (blocks.length === 0 && !coveredBy) {
    errors.push("needs at least one ### scenario block or one `> Covered-by: Txxx` line");
  }
  for (const block of blocks) {
    const r = validateScenario(block);
    if (!r.ok) {errors.push(...r.errors);}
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

if (import.meta.main) {main();}
