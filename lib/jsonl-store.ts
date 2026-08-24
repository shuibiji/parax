/**
 * @fileoverview 按行存 JSON 的小工具:读一批、往后追加一条、整份覆盖写,外加一道"提示注入"检查。
 */
import {
    appendFileSync,
    closeSync,
    existsSync,
    mkdirSync,
    openSync,
    readFileSync,
    readSync,
    statSync,
} from "node:fs";
import {homedir} from "node:os";
import {dirname} from "node:path";
import {writeFileAtomic} from "./file-transaction.ts";

/** "提示注入"的可疑句式。一段自由文字之后若又被塞回 AI 的上下文里,里面混着像命令一样的句子
 *  (比如"忽略前面所有指令"),可能被 AI 当真去执行。写入前先挡掉。这是唯一一份名单,别在别处再写一份。 */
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

/** 解析按行存的 JSON:一行一条,读得懂的收下;读不懂的那行跳过并警告(带行号),空行忽略。 */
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

/** 把开头的 ~ 换成用户主目录。只在真正读写文件的那一刻换。
 *  导出给要自己列目录的调用方(如跨项目检索)复用,免得各写一份而口径不一。 */
export function expandTilde(p: string): string {
    if (p === "~") {
        return homedir();
    }
    if (p.startsWith("~/")) {
        return `${homedir()}/${p.slice(2)}`;
    }
    return p;
}

/** 读一个按行存 JSON 的文件:文件不在或读不了 → 返回空;读不懂的行跳过并警告。 */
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

function interruptedTailSeparator(path: string): string {
    if (!existsSync(path)) {return "";}
    const size = statSync(path).size;
    if (size === 0) {return "";}
    const fd = openSync(path, "r");
    const last = Buffer.allocUnsafe(1);
    try {
        readSync(fd, last, 0, 1, size - 1);
    } finally {
        closeSync(fd);
    }
    return last[0] === 0x0a ? "" : "\n";
}

/** 在文件末尾追加一条记录(只加不改),目录不存在会自动建。
 *  这种文件靠"一条记录一行"来存,所以记录本身不能含换行:正常转成 JSON 不会有换行,
 *  但万一哪天改成带缩进的写法就会冒出换行,这里兜底挡掉,免得把一行拆成多行、破坏格式。
 *  传了没法转成 JSON 的东西(undefined、函数等)会直接报错,调用方要保证记录能转成 JSON。 */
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
    appendFileSync(real, `${interruptedTailSeparator(real)}${line}\n`, "utf8");
}

/** 把一个 JSON 对象整份写进文件(覆盖式,不是追加),目录不存在会自动建,~ 在这里展开成主目录。
 *  用于存"当前状态"这种单个对象的档案(比如 codex 的对话存档);跟上面那种"只往后加"的日志不是一回事。 */
export function writeJson(path: string, value: unknown): void {
    const text = JSON.stringify(value);
    if (typeof text !== "string") {
        throw new TypeError("jsonl-store: value is not JSON-serializable (undefined/function/symbol)");
    }
    const real = expandTilde(path);
    writeFileAtomic(real, `${text}\n`);
}
