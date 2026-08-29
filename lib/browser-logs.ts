/**
 * @fileoverview 管理仅供诊断留存的浏览器日志及其事务写入
 */

import {
    chmodSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
} from "node:fs";
import {
    basename,
    dirname,
    isAbsolute,
    join,
} from "node:path";

import {BROWSER_REQUEST_COMMANDS} from "./browser-commands.ts";
import {
    withFileLock,
    writeFileAtomic,
} from "./file-transaction.ts";

// 浏览器日志默认保留两兆字节
export const DEFAULT_BROWSER_LOG_BYTES = 2 * 1024 * 1024;

// 支持持久化的固定日志文件名
const BROWSER_LOG_NAMES = [
    "console.jsonl",
    "network.jsonl",
    "dialog.jsonl",
    "audit.jsonl",
] as const;

// 项目标识允许的字符和长度
const PROJECT_SLUG = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

// 原子替换中断后可能遗留的临时文件后缀
const ATOMIC_TEMP_SUFFIX = /^\d+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;

// 固定浏览器日志文件名
export type BrowserLogName = (typeof BROWSER_LOG_NAMES)[number];

// 严格解析后的浏览器日志记录
export type BrowserLogRecord = Record<string, unknown>;

/**
 * 将值收窄为普通对象
 * @param value 待检查的值
 * @returns 普通对象或空值
 */
function object(value: unknown): Record<string, unknown> | null {
    return typeof value === "object"
        && value !== null
        && !Array.isArray(value)
        ? value as Record<string, unknown>
        : null;
}

/**
 * 检查对象是否只包含指定字段
 * @param value 待检查对象
 * @param fields 固定字段名
 * @returns 字段集合是否完全一致
 */
function exactFields(
    value: Record<string, unknown>,
    fields: readonly string[],
): boolean {
    const actual = Object.keys(value);
    return actual.length === fields.length
        && fields.every((field) => Object.hasOwn(value, field));
}

/**
 * 检查值是否为规范的 ISO 时间
 * @param value 待检查的值
 * @returns 是否为规范时间
 */
function validTimestamp(value: unknown): value is string {
    if (typeof value !== "string") {
        return false;
    }
    try {
        return new Date(value).toISOString() === value;
    } catch {
        return false;
    }
}

/**
 * 从固定路径解析浏览器日志文件名
 * @param path 浏览器日志绝对路径
 * @returns 固定日志文件名
 */
function browserLogName(path: string): BrowserLogName {
    const name = basename(path);
    const browserDir = dirname(path);
    const slugDir = dirname(browserDir);
    const projectsDir = dirname(slugDir);
    if (
        !isAbsolute(path)
        || !(BROWSER_LOG_NAMES as readonly string[]).includes(name)
        || basename(browserDir) !== "browser"
        || basename(projectsDir) !== "projects"
        || !PROJECT_SLUG.test(basename(slugDir))
    ) {
        throw new Error("Browser log path does not match the fixed project layout");
    }
    return name as BrowserLogName;
}

/**
 * 规范化网络请求中的固定字段和请求头顺序
 * @param value 待检查的网络请求
 * @returns 规范网络请求或空值
 */
function canonicalNetworkEntry(value: unknown): Record<string, unknown> | null {
    const entry = object(value);
    const headers = object(entry?.headers);
    if (
        entry === null
        || !exactFields(entry, ["method", "url", "headers"])
        || typeof entry.method !== "string"
        || entry.method.trim() === ""
        || typeof entry.url !== "string"
        || entry.url.trim() === ""
        || headers === null
        || !Object.values(headers).every((item) => typeof item === "string")
    ) {
        return null;
    }
    return {
        method: entry.method,
        url: entry.url,
        headers: Object.fromEntries(
            Object.entries(headers).sort(([left], [right]) => left.localeCompare(right)),
        ),
    };
}

/**
 * 按日志类型校验并规范化记录字段顺序
 * @param path 浏览器日志路径
 * @param value 待检查的记录
 * @returns 规范浏览器日志记录
 */
function canonicalBrowserLogRecord(path: string, value: unknown): BrowserLogRecord {
    const name = browserLogName(path);
    const record = object(value);
    if (record === null || !validTimestamp(record.timestamp)) {
        throw new Error("Browser log record does not match the fixed schema");
    }
    if (name === "console.jsonl") {
        if (
            !exactFields(record, ["timestamp", "type", "text"])
            || typeof record.type !== "string"
            || record.type.trim() === ""
            || typeof record.text !== "string"
        ) {
            throw new Error("Browser log record does not match the fixed schema");
        }
        return {
            timestamp: record.timestamp,
            type: record.type,
            text: record.text,
        };
    }
    if (name === "network.jsonl") {
        const entry = canonicalNetworkEntry(record.entry);
        if (!exactFields(record, ["timestamp", "entry"]) || entry === null) {
            throw new Error("Browser log record does not match the fixed schema");
        }
        return {
            timestamp: record.timestamp,
            entry,
        };
    }
    if (name === "dialog.jsonl") {
        if (
            !exactFields(record, ["timestamp", "type", "message", "action"])
            || typeof record.type !== "string"
            || record.type.trim() === ""
            || typeof record.message !== "string"
            || !["accepted", "dismissed", "dismissed-default"].includes(
                record.action as string,
            )
        ) {
            throw new Error("Browser log record does not match the fixed schema");
        }
        return {
            timestamp: record.timestamp,
            type: record.type,
            message: record.message,
            action: record.action,
        };
    }

    const status = record.status;
    const fields = status === "error"
        ? ["timestamp", "command", "status", "durationMs", "error"]
        : ["timestamp", "command", "status", "durationMs"];
    if (
        !exactFields(record, fields)
        || !BROWSER_REQUEST_COMMANDS.includes(
            record.command as (typeof BROWSER_REQUEST_COMMANDS)[number],
        )
        || !["ok", "error"].includes(status as string)
        || !Number.isInteger(record.durationMs)
        || (record.durationMs as number) < 0
        || (status === "error" && typeof record.error !== "string")
    ) {
        throw new Error("Browser log record does not match the fixed schema");
    }
    const canonical: BrowserLogRecord = {
        timestamp: record.timestamp,
        command: record.command,
        status,
        durationMs: record.durationMs,
    };
    if (status === "error") {
        canonical.error = record.error;
    }
    return canonical;
}

/**
 * 序列化单条规范浏览器日志
 * @param path 浏览器日志路径
 * @param value 待序列化记录
 * @returns 带一个结尾换行的 JSONL 行
 */
function serializeBrowserLogRecord(path: string, value: unknown): string {
    return `${JSON.stringify(canonicalBrowserLogRecord(path, value))}\n`;
}

/**
 * 检查正式日志是否是普通文件
 * @param path 浏览器日志路径
 */
function requireRegularLog(path: string): void {
    if (!lstatSync(path).isFile()) {
        throw new Error("Browser log must be a regular file, not a symlink");
    }
}

/**
 * 在锁内严格读取规范浏览器日志
 * @param path 浏览器日志路径
 * @returns 日志记录或空值
 */
function readBrowserLogUnlocked(path: string): BrowserLogRecord[] | null {
    browserLogName(path);
    try {
        requireRegularLog(path);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
    const bytes = readFileSync(path);
    if (bytes.byteLength === 0) {
        throw new Error("Browser log is empty");
    }
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error("Browser log is not valid UTF-8");
    }
    if (content.includes("\0") || content.includes("\r")) {
        throw new Error("Browser log contains invalid text bytes");
    }
    if (!content.endsWith("\n") || content.endsWith("\n\n")) {
        throw new Error("Browser log must have exactly one final newline");
    }

    const records: BrowserLogRecord[] = [];
    for (const line of content.slice(0, -1).split("\n")) {
        let value: unknown;
        try {
            value = JSON.parse(line) as unknown;
        } catch {
            throw new Error("Browser log contains invalid JSON");
        }
        const canonical = canonicalBrowserLogRecord(path, value);
        if (`${line}\n` !== serializeBrowserLogRecord(path, canonical)) {
            throw new Error("Browser log contains non-canonical JSONL bytes");
        }
        records.push(canonical);
    }
    return records;
}

/**
 * 删除同一日志的原子替换临时文件
 * @param path 浏览器日志路径
 */
function cleanupBrowserLogTemps(path: string): void {
    const parent = dirname(path);
    if (!existsSync(parent)) {
        return;
    }
    const prefix = `${basename(path)}.`;
    for (const name of readdirSync(parent)) {
        if (name.startsWith(prefix) && ATOMIC_TEMP_SUFFIX.test(name.slice(prefix.length))) {
            rmSync(join(parent, name), {force: true});
        }
    }
}

/**
 * 严格读取仅供诊断留存的浏览器日志
 * @param path 浏览器日志路径
 * @returns 日志不存在时为空值，否则返回完整规范记录
 */
export function readBrowserLog(path: string): BrowserLogRecord[] | null {
    browserLogName(path);
    return readBrowserLogUnlocked(path);
}

/**
 * 事务式追加并裁剪仅供诊断留存的浏览器日志
 * @param path 浏览器日志路径
 * @param value 需要序列化的日志内容
 * @param maxBytes 日志文件允许的最大字节数
 */
export function appendBrowserLog(
    path: string,
    value: unknown,
    maxBytes = DEFAULT_BROWSER_LOG_BYTES,
): void {
    browserLogName(path);
    if (!Number.isInteger(maxBytes) || maxBytes < 1) {
        throw new Error("Browser log size limit must be a positive integer");
    }
    const canonical = canonicalBrowserLogRecord(path, value);
    const line = serializeBrowserLogRecord(path, canonical);
    if (Buffer.byteLength(line) > maxBytes) {
        throw new Error("Browser log entry exceeds the size limit");
    }

    const parent = dirname(path);
    mkdirSync(parent, {recursive: true, mode: 0o700});
    chmodSync(parent, 0o700);
    withFileLock(path, "browser log write", () => {
        cleanupBrowserLogTemps(path);
        const records = readBrowserLogUnlocked(path) ?? [];
        const lines = [...records, canonical].map(
            (record) => serializeBrowserLogRecord(path, record),
        );
        const kept: string[] = [];
        let bytes = 0;
        for (let index = lines.length - 1; index >= 0; index--) {
            const candidate = lines[index]!;
            const candidateBytes = Buffer.byteLength(candidate);
            if (bytes + candidateBytes > maxBytes) {
                break;
            }
            kept.unshift(candidate);
            bytes += candidateBytes;
        }
        writeFileAtomic(path, kept.join(""), 0o600);
        chmodSync(path, 0o600);
        readBrowserLogUnlocked(path);
    });
}

/**
 * 浏览器守护进程诊断日志记录
 */
export interface BrowserRuntimeLogRecord {
    timestamp: string;
    message: string;
}

/**
 * 浏览器守护进程诊断日志写入选项
 */
export interface BrowserRuntimeLogOptions {
    maxBytes?: number;
    now?: () => Date;
}

/**
 * 校验浏览器守护进程诊断日志路径
 * @param path 诊断日志路径
 */
function requireBrowserRuntimeLogPath(path: string): void {
    const browserDir = dirname(path);
    const slugDir = dirname(browserDir);
    if (
        !isAbsolute(path)
        || basename(path) !== "browser.log"
        || basename(browserDir) !== "browser"
        || basename(dirname(slugDir)) !== "projects"
        || !PROJECT_SLUG.test(basename(slugDir))
    ) {
        throw new Error("Browser runtime log path does not match the fixed project layout");
    }
}

/**
 * 序列化浏览器守护进程诊断日志记录
 * @param record 诊断日志记录
 * @returns 带一个结尾换行的日志行
 */
function serializeBrowserRuntimeLogRecord(record: BrowserRuntimeLogRecord): string {
    return `[${record.timestamp}] ${record.message}\n`;
}

/**
 * 在锁内严格读取浏览器守护进程诊断日志
 * @param path 诊断日志路径
 * @returns 日志记录或空值
 */
function readBrowserRuntimeLogUnlocked(path: string): BrowserRuntimeLogRecord[] | null {
    requireBrowserRuntimeLogPath(path);
    try {
        requireRegularLog(path);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
    const bytes = readFileSync(path);
    if (bytes.byteLength === 0) {
        throw new Error("Browser runtime log is empty");
    }
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error("Browser runtime log is not valid UTF-8");
    }
    if (content.includes("\0") || content.includes("\r")) {
        throw new Error("Browser runtime log contains invalid text bytes");
    }
    if (!content.endsWith("\n") || content.endsWith("\n\n")) {
        throw new Error("Browser runtime log must have exactly one final newline");
    }

    const records = content.slice(0, -1).split("\n").map((line) => {
        const match = /^\[([^\]]+)\] (.+)$/.exec(line);
        if (!match || !validTimestamp(match[1])) {
            throw new Error("Browser runtime log contains an invalid record");
        }
        const record = {timestamp: match[1], message: match[2]!};
        if (`${line}\n` !== serializeBrowserRuntimeLogRecord(record)) {
            throw new Error("Browser runtime log contains non-canonical bytes");
        }
        return record;
    });
    return records;
}

/**
 * 严格读取仅供诊断留存的浏览器守护进程日志
 * @param path 诊断日志路径
 * @returns 日志不存在时为空值，否则返回完整记录
 */
export function readBrowserRuntimeLog(path: string): BrowserRuntimeLogRecord[] | null {
    return readBrowserRuntimeLogUnlocked(path);
}

/**
 * 事务式追加并裁剪浏览器守护进程诊断日志
 * @param path 诊断日志路径
 * @param message 受控诊断消息
 * @param options 日志大小和时钟选项
 */
export function appendBrowserRuntimeLog(
    path: string,
    message: string,
    options: BrowserRuntimeLogOptions = {},
): void {
    requireBrowserRuntimeLogPath(path);
    if (
        message.length === 0
        || message.includes("\n")
        || message.includes("\r")
        || message.includes("\0")
    ) {
        throw new Error("Browser runtime log message must be one nonempty text line");
    }
    const maxBytes = options.maxBytes ?? 1_000_000;
    if (!Number.isInteger(maxBytes) || maxBytes < 1) {
        throw new Error("Browser runtime log size limit must be a positive integer");
    }
    const record = {
        timestamp: (options.now?.() ?? new Date()).toISOString(),
        message,
    };
    const line = serializeBrowserRuntimeLogRecord(record);
    if (Buffer.byteLength(line) > maxBytes) {
        throw new Error("Browser runtime log entry exceeds the size limit");
    }

    const parent = dirname(path);
    mkdirSync(parent, {recursive: true, mode: 0o700});
    chmodSync(parent, 0o700);
    withFileLock(path, "browser runtime log write", () => {
        cleanupBrowserLogTemps(path);
        const records = readBrowserRuntimeLogUnlocked(path) ?? [];
        const lines = [...records, record].map(serializeBrowserRuntimeLogRecord);
        const kept: string[] = [];
        let bytes = 0;
        for (let index = lines.length - 1; index >= 0; index--) {
            const candidate = lines[index]!;
            const candidateBytes = Buffer.byteLength(candidate);
            if (bytes + candidateBytes > maxBytes) {
                break;
            }
            kept.unshift(candidate);
            bytes += candidateBytes;
        }
        writeFileAtomic(path, kept.join(""), 0o600);
        chmodSync(path, 0o600);
        readBrowserRuntimeLogUnlocked(path);
    });
}
