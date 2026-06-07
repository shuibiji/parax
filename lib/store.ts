// store.ts — 文件 I/O 层(I1)。展开 ~、jsonl 读写(复用 contracts.parseJsonlLines + F1 兜底)、
// 文本读写、按 `##` 段覆写。这是唯一碰 fs 的薄层;契约纯函数在 contracts.ts。
import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { parseJsonlLines } from "./contracts.ts";

/** 展开开头的 ~ 为 $HOME(契约里的 ~/.strictest-father 在 I/O 边界展开;见 paths.ts)。 */
export function expandTilde(p: string): string {
  if (p === "~") {return homedir();}
  if (p.startsWith("~/")) {return `${homedir()}/${p.slice(2)}`;}
  return p;
}

/** 读文本;文件缺失 → 空串(F1 的文本侧)。 */
export function readText(path: string): string {
  const real = expandTilde(path);
  return existsSync(real) ? readFileSync(real, "utf8") : "";
}

/** 写文本,自动 mkdir -p。 */
export function writeText(path: string, content: string): void {
  const real = expandTilde(path);
  mkdirSync(dirname(real), { recursive: true });
  writeFileSync(real, content, "utf8");
}

/** 读 jsonl:缺/空 → [](F1);坏行跳过 + warn 到 stderr(SC-10)。 */
export function readJsonl(path: string): unknown[] {
  const { records, warnings } = parseJsonlLines(readText(path));
  for (const w of warnings) {console.warn(`[store] ${path}: ${w}`);}
  return records;
}

/** 追加一条 jsonl 记录(只增),自动 mkdir -p。 */
export function appendJsonl(path: string, record: unknown): void {
  const real = expandTilde(path);
  mkdirSync(dirname(real), { recursive: true });
  appendFileSync(real, `${JSON.stringify(record)}\n`, "utf8");
}
