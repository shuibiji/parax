/**
 * @fileoverview JSONL 存储基元:读行、写行、注入检测。
 */
import {existsSync, readFileSync, mkdirSync, appendFileSync} from "node:fs";
import {homedir} from "node:os";
import {dirname} from "node:path";

/** 提示注入模式:自由文本被重新注入 agent 上下文时,若命中指令样片段会被当作指令执行。
 *  写入前拒绝。唯一一份,调用方不要再声明第二份。 */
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

/** 解析 JSONL 文本:逐行 JSON.parse;坏行跳过 + warning(含行号),空白行忽略。 */
function parseJsonlLines(content: string): { records: unknown[]; warnings: string[] } {
    const records: unknown[] = [];
    const warnings: string[] = [];
    if (content.length === 0) {
        return {records, warnings};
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
    return {records, warnings};
}

/** 展开开头的 ~ 为 $HOME。I/O 边界展开。 */
function expandTilde(p: string): string {
    if (p === "~") {
        return homedir();
    }
    if (p.startsWith("~/")) {
        return `${homedir()}/${p.slice(2)}`;
    }
    return p;
}

/** 读 jsonl 文件:缺文件/读失败 → [];坏行跳过 + warn 到 stderr。 */
export function readJsonl(path: string): unknown[] {
    const real = expandTilde(path);
    let text = "";
    if (existsSync(real)) {
        try {
            text = readFileSync(real, "utf8");
        } catch {
            console.warn(`[jsonl] ${path}: cannot read, returning empty`);
            return [];
        }
    }
    const {records, warnings} = parseJsonlLines(text);
    for (const w of warnings) {
        console.warn(`[jsonl] ${path}: ${w}`);
    }
    return records;
}

/** 追加一条 jsonl 记录(只增),自动 mkdir -p。
 *  防御内嵌换行:JSON.stringify 单参数模式不会产出字面 \\n,
 *  但若未来改为带空格美化则会产生,此处兜底拒绝以免破坏 JSONL 单行不变量。
 *  若传 undefined/function/symbol 会抛 TypeError,
 *  调用方应保证 record 可 JSON 序列化。 */
export function appendJsonl(path: string, record: unknown): void {
    const line = JSON.stringify(record);
    if (typeof line !== "string") {
        throw new TypeError("jsonl-store: record is not JSON-serializable (undefined/function/symbol)");
    }
    if (line.includes("\n")) {
        throw new Error("jsonl-store: record serialized to multiple lines (embedded newline)");
    }
    const real = expandTilde(path);
    mkdirSync(dirname(real), {recursive: true});
    appendFileSync(real, `${line}\n`, "utf8");
}
