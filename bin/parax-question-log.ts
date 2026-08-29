#!/usr/bin/env bun
/**
 * @fileoverview 管理项目问题日志的严格 JSONL 读写和统计
 */

import {existsSync, readFileSync} from "node:fs";
import {homedir} from "node:os";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {hasInjection} from "../lib/jsonl-store.ts";
import {slugify} from "./parax-slug.ts";

// 提问日志允许的来源
const ALLOWED_SOURCES = [
    "agent",
    "hook",
    "auq-other",
    "auto-decided",
    "codex-import-marker",
    "codex-import-pattern",
] as const;
// 提问日志允许的问题类别
const ALLOWED_CATEGORIES = [
    "approval",
    "clarification",
    "routing",
    "cherry-pick",
    "feedback-loop",
] as const;
// 提问日志允许的决策门类型
const ALLOWED_DOORS = ["one-way", "two-way"] as const;
// Skill 和问题编号格式
const KEBAB = /^[a-z0-9-]+$/;
// 问题事件编号格式
const QUESTION_EVENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// 日志时间接受的 UTC 时间格式
const ISO_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d{1,9})?Z$/;
// 写入请求允许的闭合字段
const QUESTION_LOG_INPUT_FIELDS = new Set([
    "skill",
    "question_id",
    "question_summary",
    "source",
    "tool_use_id",
    "question_event_id",
    "free_text",
    "category",
    "door_type",
    "options_count",
    "user_choice",
    "recommended",
    "session_id",
    "ts",
]);
// 持久记录使用的固定字段顺序
const QUESTION_LOG_FIELDS = [
    "skill",
    "question_id",
    "question_summary",
    "source",
    "tool_use_id",
    "question_event_id",
    "free_text",
    "category",
    "door_type",
    "options_count",
    "user_choice",
    "recommended",
    "followed_recommendation",
    "session_id",
    "ts",
] as const;
// 持久记录允许的闭合字段
const QUESTION_LOG_PERSISTED_FIELDS = new Set<string>(QUESTION_LOG_FIELDS);

/**
 * 提问日志记录
 */
interface QuestionLogRecord {
    skill: string;
    question_id: string;
    question_summary: string;
    source: (typeof ALLOWED_SOURCES)[number];
    tool_use_id?: string;
    question_event_id?: string;
    free_text?: string;
    category?: (typeof ALLOWED_CATEGORIES)[number];
    door_type?: (typeof ALLOWED_DOORS)[number];
    options_count?: number;
    user_choice: string;
    recommended?: string;
    followed_recommendation?: boolean;
    session_id?: string;
    ts: string;
}

/**
 * 单个问题的统计行
 */
interface QuestionLogStatsRow {
    question_id: string;
    count: number;
    skill: string;
    question_summary: string;
    followed: number;
    overridden: number;
    auto_decided: number;
}

/**
 * 输出统一错误并终止进程
 * @param message 错误消息
 */
function fail(message: string): never {
    process.stderr.write(`parax-question-log: ${message}\n`);
    process.exit(1);
}

/**
 * 按输入来源输出校验错误
 * @param message 错误消息
 * @param persisted 是否正在解析持久记录
 */
function reject(message: string, persisted: boolean): never {
    fail(persisted ? `corrupt question log: ${message}` : message);
}

/**
 * 返回提问日志的数据根目录
 * @returns 数据根目录
 */
function stateRoot(): string {
    return process.env.PARAX_STATE_ROOT || `${homedir()}/.parax`;
}

/**
 * 根据远端地址或当前目录生成项目代号
 * @returns 项目代号
 */
function resolveSlug(): string {
    const result = Bun.spawnSync(["git", "remote", "get-url", "origin"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    const remote = result.exitCode === 0 ? result.stdout.toString().trim() : "";
    return slugify(remote || process.cwd());
}

/**
 * 返回当前项目的问题日志路径
 * @returns 问题日志路径
 */
function questionLogFile(): string {
    return `${stateRoot()}/projects/${resolveSlug()}/question-log.jsonl`;
}

/**
 * 移除推荐选项标签后缀
 * @param value 选项值
 * @returns 可用于比较的选项文本
 */
function stripRecommendation(value: string): string {
    return value.replace(/\(recommended\)\s*$/i, "").trim();
}

/**
 * 校验并规范日志时间
 * @param value 待校验时间
 * @param persisted 是否正在解析持久记录
 * @returns 规范 UTC 时间
 */
function normalizeTimestamp(value: unknown, persisted: boolean): string {
    if (typeof value !== "string") {
        reject("ts must be a valid UTC ISO 8601 timestamp", persisted);
    }
    const match = ISO_TIMESTAMP.exec(value);
    if (!match) {
        reject("ts must be a valid UTC ISO 8601 timestamp", persisted);
    }
    const parsed = new Date(value);
    if (
        Number.isNaN(parsed.getTime())
        || parsed.toISOString().slice(0, 19) !== `${match[1]}T${match[2]}`
    ) {
        reject("ts must be a valid UTC ISO 8601 timestamp", persisted);
    }
    return parsed.toISOString();
}

/**
 * 规范单行有界文本
 * @param value 待校验值
 * @param field 字段名
 * @param limit 最大长度
 * @param required 是否要求非空
 * @param persisted 是否正在解析持久记录
 * @returns 规范文本
 */
function boundedText(
    value: unknown,
    field: string,
    limit: number,
    required: boolean,
    persisted: boolean,
): string {
    if (typeof value !== "string") {
        reject(`${field} must be string`, persisted);
    }
    if (value.includes("\0") || value.includes("\r")) {
        reject(`${field} contains invalid control characters`, persisted);
    }
    const normalized = value.replace(/\n+/g, " ").slice(0, limit);
    if (required && normalized.length === 0) {
        reject(`${field} required`, persisted);
    }
    return normalized;
}

/**
 * 按固定字段顺序投影提问记录
 * @param record 已校验记录
 * @returns 固定字段顺序的记录
 */
function canonicalRecord(record: Record<string, unknown>): QuestionLogRecord {
    return Object.fromEntries(
        QUESTION_LOG_FIELDS
            .filter((field) => record[field] !== undefined)
            .map((field) => [field, record[field]]),
    ) as unknown as QuestionLogRecord;
}

/**
 * 校验并规范提问日志记录
 * @param value 待校验记录
 * @param persisted 是否正在解析持久记录
 * @returns 固定字段顺序的记录
 */
function validateRecord(value: unknown, persisted: boolean): QuestionLogRecord {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        reject("record must be a JSON object", persisted);
    }
    const input = value as Record<string, unknown>;
    const allowed = persisted ? QUESTION_LOG_PERSISTED_FIELDS : QUESTION_LOG_INPUT_FIELDS;
    const unknown = Object.keys(input).filter((field) => !allowed.has(field));
    if (unknown.length > 0) {
        reject(`unknown field: ${unknown.join(", ")}`, persisted);
    }

    const skill = boundedText(input.skill, "skill", 64, true, persisted);
    if (!KEBAB.test(skill)) {
        reject("invalid skill, must be kebab-case", persisted);
    }
    const questionId = boundedText(input.question_id, "question_id", 64, true, persisted);
    if (!KEBAB.test(questionId)) {
        reject("invalid question_id, must be kebab-case <=64 chars", persisted);
    }
    const questionSummary = boundedText(
        input.question_summary,
        "question_summary",
        200,
        true,
        persisted,
    );
    if (hasInjection(questionSummary)) {
        reject("question_summary contains suspicious content, rejected", persisted);
    }

    let source: QuestionLogRecord["source"];
    if (input.source === undefined) {
        if (persisted) {
            reject("source required", true);
        }
        source = "agent";
    } else if (
        typeof input.source !== "string"
        || !ALLOWED_SOURCES.includes(input.source as QuestionLogRecord["source"])
    ) {
        reject("invalid source", persisted);
    } else {
        source = input.source as QuestionLogRecord["source"];
    }

    const normalized: Record<string, unknown> = {
        skill,
        question_id: questionId,
        question_summary: questionSummary,
        source,
    };
    if (input.tool_use_id !== undefined) {
        normalized.tool_use_id = boundedText(
            input.tool_use_id,
            "tool_use_id",
            128,
            false,
            persisted,
        );
    }
    if (input.question_event_id !== undefined) {
        if (
            typeof input.question_event_id !== "string"
            || !QUESTION_EVENT_ID.test(input.question_event_id)
        ) {
            reject("question_event_id must be a UUID v4", persisted);
        }
        normalized.question_event_id = input.question_event_id.toLowerCase();
    }
    if (input.free_text !== undefined) {
        normalized.free_text = boundedText(input.free_text, "free_text", 300, false, persisted);
    }
    if (input.category !== undefined) {
        if (
            typeof input.category !== "string"
            || !ALLOWED_CATEGORIES.includes(
                input.category as QuestionLogRecord["category"] & string,
            )
        ) {
            reject("invalid category", persisted);
        }
        normalized.category = input.category;
    }
    if (input.door_type !== undefined) {
        if (
            typeof input.door_type !== "string"
            || !ALLOWED_DOORS.includes(input.door_type as QuestionLogRecord["door_type"] & string)
        ) {
            reject("invalid door_type", persisted);
        }
        normalized.door_type = input.door_type;
    }
    if (input.options_count !== undefined) {
        if (
            typeof input.options_count !== "number"
            || !Number.isInteger(input.options_count)
            || input.options_count < 1
            || input.options_count > 26
        ) {
            reject("options_count must be integer in [1, 26]", persisted);
        }
        normalized.options_count = input.options_count;
    }

    const userChoice = boundedText(input.user_choice, "user_choice", 64, true, persisted);
    normalized.user_choice = userChoice;
    let recommended: string | undefined;
    if (input.recommended !== undefined) {
        recommended = boundedText(input.recommended, "recommended", 64, false, persisted);
        normalized.recommended = recommended;
    }
    const followed = recommended !== undefined && userChoice !== "__unknown__"
        ? stripRecommendation(userChoice) === stripRecommendation(recommended)
        : undefined;
    if (persisted) {
        const hasFollowed = Object.hasOwn(input, "followed_recommendation");
        if (
            (followed === undefined && hasFollowed)
            || (followed !== undefined && input.followed_recommendation !== followed)
        ) {
            reject("followed_recommendation does not match user_choice and recommended", true);
        }
    }
    if (followed !== undefined) {
        normalized.followed_recommendation = followed;
    }
    if (input.session_id !== undefined) {
        normalized.session_id = boundedText(input.session_id, "session_id", 64, false, persisted);
    }
    if (input.ts === undefined) {
        if (persisted) {
            reject("ts required", true);
        }
        normalized.ts = new Date().toISOString();
    } else {
        normalized.ts = normalizeTimestamp(input.ts, persisted);
    }
    return canonicalRecord(normalized);
}

/**
 * 序列化完整问题日志
 * @param records 已校验记录
 * @returns 规范 JSONL 字节
 */
function serializeRecords(records: readonly QuestionLogRecord[]): string {
    return `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
}

/**
 * 严格读取完整问题日志
 * @param file 日志文件路径
 * @returns 已校验记录
 */
function readRecords(file: string): QuestionLogRecord[] {
    if (!existsSync(file)) {
        return [];
    }
    let text: string;
    try {
        text = readFileSync(file, "utf8");
    } catch {
        fail(`corrupt question log: cannot read ${file}`);
    }
    if (
        text.length === 0
        || text.includes("\0")
        || text.includes("\r")
        || !text.endsWith("\n")
        || text.endsWith("\n\n")
    ) {
        fail(`corrupt question log: must use LF and exactly one final newline: ${file}`);
    }
    const lines = text.slice(0, -1).split("\n");
    if (lines.some((line) => line.length === 0)) {
        fail(`corrupt question log: blank records are not allowed: ${file}`);
    }
    const records = lines.map((line, index) => {
        let parsed: unknown;
        try {
            parsed = JSON.parse(line);
        } catch {
            fail(`corrupt question log: invalid JSON at line ${index + 1}: ${file}`);
        }
        return validateRecord(parsed, true);
    });
    if (serializeRecords(records) !== text) {
        fail(`corrupt question log: bytes are not canonical: ${file}`);
    }
    return records;
}

/**
 * 判断提问事件是否已经写入日志
 * @param records 完整日志记录
 * @param candidate 待写入记录
 * @returns 是否为重复事件
 */
function isDuplicate(
    records: readonly QuestionLogRecord[],
    candidate: QuestionLogRecord,
): boolean {
    if (!candidate.question_event_id && !candidate.tool_use_id) {
        return false;
    }
    return records.some((record) => (
        candidate.question_event_id !== undefined
            ? record.question_event_id === candidate.question_event_id
            : record.source === candidate.source && record.tool_use_id === candidate.tool_use_id
    ));
}

/**
 * 构建严格问题统计
 * @param records 完整日志记录
 * @returns 排序后的问题统计
 */
function buildStats(records: readonly QuestionLogRecord[]): QuestionLogStatsRow[] {
    const byId = new Map<string, QuestionLogStatsRow>();
    for (const record of records) {
        let row = byId.get(record.question_id);
        if (!row) {
            row = {
                question_id: record.question_id,
                count: 0,
                skill: record.skill,
                question_summary: record.question_summary,
                followed: 0,
                overridden: 0,
                auto_decided: 0,
            };
            byId.set(record.question_id, row);
        }
        row.count++;
        if (record.source === "auto-decided") {
            row.auto_decided++;
        }
        if (record.followed_recommendation === true) {
            row.followed++;
        } else if (record.followed_recommendation === false) {
            row.overridden++;
        }
    }
    return [...byId.values()].sort((left, right) => (
        right.count - left.count || left.question_id.localeCompare(right.question_id)
    ));
}

/**
 * 写入一条问题日志记录
 * @param input JSON 载荷
 */
function writeRecord(input: string): void {
    let parsed: unknown;
    try {
        parsed = JSON.parse(input);
    } catch {
        fail("invalid JSON");
    }
    const candidate = validateRecord(parsed, false);
    const file = questionLogFile();
    const duplicate = withFileLock(file, "parax-question-log", () => {
        const records = readRecords(file);
        if (isDuplicate(records, candidate)) {
            return true;
        }
        writeFileAtomic(file, serializeRecords([...records, candidate]));
        readRecords(file);
        return false;
    });
    if (duplicate) {
        process.stdout.write("DEDUP: skipped (duplicate question event)\n");
    }
}

/**
 * 严格读取并输出问题日志
 */
function outputRecords(): void {
    const file = questionLogFile();
    const records = withFileLock(file, "parax-question-log read", () => readRecords(file));
    process.stdout.write(`${JSON.stringify(records)}\n`);
}

/**
 * 严格读取并输出问题统计
 */
function outputStats(): void {
    const file = questionLogFile();
    const result = withFileLock(file, "parax-question-log stats", () => {
        const exists = existsSync(file);
        const records = readRecords(file);
        const rows = buildStats(records);
        return {
            status: exists ? "ready" : "absent",
            log_path: file,
            record_count: records.length,
            question_count: rows.length,
            rows,
        };
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
}

/**
 * 分派问题日志命令
 * @param argv 命令参数
 */
function dispatch(argv: readonly string[]): void {
    if (argv[0] === "--read") {
        if (argv.length !== 1) {
            fail("--read does not accept arguments");
        }
        outputRecords();
        return;
    }
    if (argv[0] === "--stats") {
        if (argv.length !== 1) {
            fail("--stats does not accept arguments");
        }
        outputStats();
        return;
    }
    if (argv.length !== 1) {
        fail("expected exactly one JSON payload");
    }
    if (argv[0]!.startsWith("--")) {
        fail(`unknown subcommand '${argv[0]}'`);
    }
    writeRecord(argv[0]!);
}

if (import.meta.main) {
    dispatch(process.argv.slice(2));
}
