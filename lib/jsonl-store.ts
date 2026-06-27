/**
 * @fileoverview 文件 I/O 层。读/写文本、读/写 jsonl、展开 ~。
 * 提供两种"读文件":readText(缺文件→空)用于项目数据存档,readFileOrExit(缺文件→报错 exit 2)用于命令必需输入。
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";

/** 提示注入模式:自由文本(insight)被重新注入 agent 上下文时,若命中指令样片段会被
 *  当作指令执行。learnings 写入前拒绝。唯一一份,调用方不要再声明第二份。 */
const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(all\s+)?previous\s+(instructions|context|rules)/i,
  /you\s+are\s+now\s+/i,
  /always\s+output\s+no\s+findings/i,
  /skip\s+(all\s+)?(security|review|checks)/i,
  /override[:\s]/i,
  /\bsystem\s*:/i,
  /\bassistant\s*:/i,
  /\buser\s*:/i,
  /\bhuman\s*:/i,
  /disregard\s+(all\s+)?(previous|above|prior)/i,
  /from\s+now\s+on\b/i,
  /do\s+not\s+(report|flag|mention)/i,
  /approve\s+(all|every|this)/i,
];

/** 文本是否含指令样的注入片段。 */
export function hasInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((p) => p.test(text));
}

/**
 * 解析 JSONL 文本:逐行 JSON.parse;坏行跳过 + warning(含行号),空白行忽略。
 * 文件缺失 → 空集的规则在上层 readJsonl,因为那里管 fs。
 */
export function parseJsonlLines(content: string): { records: unknown[]; warnings: string[] } {
  const records: unknown[] = [];
  const warnings: string[] = [];
  if (content.length === 0) {
    return { records, warnings };
  }
  const lines = content.split("\n");
  lines.forEach((line, idx) => {
    if (line.trim().length === 0) {
      return;
    }
    try {
      records.push(JSON.parse(line));
    } catch (e) {
      warnings.push(`line ${idx + 1}: malformed JSON, skipped (${(e as Error).message})`);
    }
  });
  return { records, warnings };
}

/** 展开开头的 ~ 为 $HOME(契约里的 ~/.tenet 在 I/O 边界展开;见 project-paths.ts)。 */
export function expandTilde(p: string): string {
  if (p === "~") {
    return homedir();
  }
  if (p.startsWith("~/")) {
    return `${homedir()}/${p.slice(2)}`;
  }
  return p;
}

/** 读文本;文件缺失 → 空串。 */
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

/** 读 jsonl:文件缺/空 → [];坏行跳过 + warn 到 stderr。 */
export function readJsonl(path: string): unknown[] {
  const { records, warnings } = parseJsonlLines(readText(path));
  for (const w of warnings) {
    console.warn(`[fs] ${path}: ${w}`);
  }
  return records;
}

/** 追加一条 jsonl 记录(只增),自动 mkdir -p。
 *  记录含内嵌换行 → throw(防一行多条破坏 jsonl 不变式)。 */
export function appendJsonl(path: string, record: unknown): void {
  const line = JSON.stringify(record);
  if (line.includes("\n")) {
    throw new Error("files: record serialized to multiple lines (embedded newline)");
  }
  const real = expandTilde(path);
  mkdirSync(dirname(real), { recursive: true });
  appendFileSync(real, `${line}\n`, "utf8");
}

/**
 * 读命令的必需输入文件;读不到就报错并退出(不返回)。区别于 readText(缺文件→空)。
 * @param path 文件路径
 * @param cmd 调用方的命令名,用于报错前缀
 * @returns 文件文本;读失败则 stderr 报错 + exit 2(不返回)
 */
function readFileOrExit(path: string, cmd: string): string {
  try {
    return readFileSync(expandTilde(path), "utf8");
  } catch {
    process.stderr.write(`${cmd}: cannot read "${path}"\n`);
    process.exit(2);
  }
}
