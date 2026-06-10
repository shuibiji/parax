// sf-design-tasks-validate.ts — 校验 design-tasks.jsonl(拆分清单)的结构(门禁式)。
// 用法:bun sf-design-tasks-validate.ts <designTasksPath>
// 消费方契约:stdout = {ok, errors[]} JSON;结构非法 → exit 1,合法 → exit 0;路径读不了 → exit 2。
// 拆分清单逻辑内联(单消费者:仅本命令);jsonl 解析走 lib/jsonl.ts,读文件走 lib/store.ts。
import { readFileOrExit } from "../lib/store.ts";
import { parseJsonlLines } from "../lib/jsonl.ts";

/**
 * 纯逻辑:校验拆分清单所有行。坏 JSON 行直接算错(校验器不容忍跳过)。
 * 每行须:id 非空字符串且全局唯一 / title 非空字符串 / design_doc 为 null 或非空字符串。
 * @param records 已逐行 JSON.parse 的对象(parseJsonlLines 的成功行)
 * @param malformedLines parseJsonlLines 报告的坏 JSON 行说明
 * @returns 错误列表(空 = 全合法)
 */
export function validateDesignTasks(records: unknown[], malformedLines: string[]): string[] {
  const errors: string[] = [...malformedLines];
  const seenIds = new Set<string>();
  records.forEach((rec, i) => {
    const row = i + 1;
    if (typeof rec !== "object" || rec === null) {
      errors.push(`row ${row}: not an object`);
      return;
    }
    const r = rec as Record<string, unknown>;
    const id = r["id"];
    if (typeof id !== "string" || id.length === 0) {
      errors.push(`row ${row}: id must be a non-empty string`);
    } else if (seenIds.has(id)) {
      errors.push(`row ${row}: duplicate id "${id}"`);
    } else {
      seenIds.add(id);
    }
    if (typeof r["title"] !== "string" || (r["title"] as string).trim().length === 0) {
      errors.push(`row ${row}: title must be a non-empty string`);
    }
    const dd = r["design_doc"];
    if (!(dd === null || (typeof dd === "string" && dd.length > 0))) {
      errors.push(`row ${row}: design_doc must be null or a non-empty string`);
    }
  });
  return errors;
}

function main(): void {
  const path = process.argv[2] ?? "";
  const text = readFileOrExit(path, "sf-design-tasks-validate"); // 读不了 → exit 2(不返回)
  const { records, warnings } = parseJsonlLines(text);
  const errors = validateDesignTasks(records, warnings);
  process.stdout.write(JSON.stringify({ ok: errors.length === 0, errors }));
  process.exit(errors.length === 0 ? 0 : 1);
}

if (import.meta.main) {main();}
