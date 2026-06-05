// store.ts — 文件 I/O 层(I1)。展开 ~、jsonl 读写(复用 contracts.parseJsonlLines + F1 兜底)、
// 文本读写、按 `##` 段覆写。这是唯一碰 fs 的薄层;契约纯函数在 contracts.ts。
import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { parseJsonlLines } from "./contracts.ts";

/** 展开开头的 ~ 为 $HOME(契约里的 ~/.strictest-father 在 I/O 边界展开;见 paths.ts)。 */
export function expandTilde(p: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return `${homedir()}/${p.slice(2)}`;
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
  for (const w of warnings) console.warn(`[store] ${path}: ${w}`);
  return records;
}

/** 删除文件(幂等:不存在 = no-op)。unfreeze 删 freeze-dir.txt 用。 */
export function remove(path: string): void {
  rmSync(expandTilde(path), { force: true });
}

/** 追加一条 jsonl 记录(只增),自动 mkdir -p。 */
export function appendJsonl(path: string, record: unknown): void {
  const real = expandTilde(path);
  mkdirSync(dirname(real), { recursive: true });
  appendFileSync(real, `${JSON.stringify(record)}\n`, "utf8");
}

/**
 * 插入/覆写一个 `## ` 段(autoplan/implement/review/reflect 写回设计文档用)。
 * - 段已存在 → 用 header+body 覆写其整块(从该 `## ` 到下一个 `## ` 之间),不重复 header、不动其它段。
 * - 段不存在 → 追加到文末。
 */
export function upsertSection(text: string, header: string, body: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === header);
  if (start === -1) {
    if (text.length === 0) return `${header}\n${body}\n`; // 空文档不加前导空行
    const sep = text.endsWith("\n") ? "" : "\n";
    return `${text}${sep}\n${header}\n${body}\n`;
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i]!)) {
      end = i;
      break;
    }
  }
  return [...lines.slice(0, start), header, body, ...lines.slice(end)].join("\n");
}
