#!/usr/bin/env bun
/**
 * @fileoverview 校验并追加项目提问日志
 */

import {appendFileSync, existsSync, mkdirSync, readFileSync} from "node:fs";
import {homedir} from "node:os";

import {withFileLock} from "../lib/file-transaction.ts";
import {hasInjection} from "../lib/jsonl-store.ts";
import {slugify} from "./parax-slug.ts";

// 用户字段和脚本补充字段组成的日志记录
type LogRecord = Record<string, unknown>;

// 提问日志允许使用的闭集字段值
const ALLOWED_SOURCES = [
    "agent",
    "hook",
    "auq-other",
    "auto-decided",
    "codex-import-marker",
    "codex-import-pattern",
];
const ALLOWED_CATEGORIES = ["approval", "clarification", "routing", "cherry-pick", "feedback-loop"];
const ALLOWED_DOORS = ["one-way", "two-way"];
const KEBAB = /^[a-z0-9-]+$/;
const QUESTION_EVENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * 输出统一错误并终止进程
 * @param msg 错误消息
 */
function fail(msg: string): never {
    process.stderr.write(`parax-question-log: ${msg}\n`);
    process.exit(1);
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
 * 移除推荐选项标签后缀
 * @param value 选项值
 * @returns 可用于比较的选项文本
 */
function stripRec(value: unknown): string {
    return String(value).replace(/\(recommended\)\s*$/i, "").trim();
}

/**
 * 检查提问事件是否已经写入日志
 *
 * 有事件编号时扫描完整日志否则按来源和工具调用编号检查最近一百行
 * @param logFile 日志文件路径
 * @param source 记录来源
 * @param toolUseId 工具调用编号
 * @param questionEventId 提问事件编号
 * @returns 是否为重复事件
 */
function isDuplicate(
    logFile: string,
    source: string,
    toolUseId: unknown,
    questionEventId: unknown,
): boolean {
    if (!questionEventId && !toolUseId) {
        return false;
    }
    if (!existsSync(logFile)) {
        return false;
    }

    let lines: string[];
    try {
        lines = readFileSync(logFile, "utf8").trim().split("\n");
        if (!questionEventId) {
            lines = lines.slice(-100);
        }
    } catch {
        return false;
    }

    const wantedTool = toolUseId ? `${source}:${toolUseId}` : "";
    for (const line of lines) {
        try {
            const parsed = JSON.parse(line) as Record<string, unknown>;
            if (questionEventId && parsed.question_event_id === questionEventId) {
                return true;
            }
            if (
                wantedTool
                && parsed.source
                && parsed.tool_use_id
                && `${parsed.source}:${parsed.tool_use_id}` === wantedTool
            ) {
                return true;
            }
        } catch {
            // 损坏的旧记录不影响其余记录的去重判断
        }
    }
    return false;
}

/**
 * 校验并规整提问日志记录
 * @param record 待校验记录
 * @returns 可写入日志的记录
 */
function validate(record: LogRecord): LogRecord {
    if (!record.skill || !KEBAB.test(String(record.skill))) {
        fail("invalid skill, must be kebab-case");
    }
    if (
        !record.question_id
        || !KEBAB.test(String(record.question_id))
        || String(record.question_id).length > 64
    ) {
        fail("invalid question_id, must be kebab-case <=64 chars");
    }

    // 闭集字段不做字符串转换避免对象或数组绕过校验
    if (record.source !== undefined) {
        if (!ALLOWED_SOURCES.includes(record.source as string)) {
            fail("invalid source");
        }
    } else {
        record.source = "agent";
    }
    if (record.tool_use_id !== undefined) {
        if (typeof record.tool_use_id !== "string" || record.tool_use_id.length > 128) {
            fail("tool_use_id must be string <=128 chars");
        }
    }
    if (record.question_event_id !== undefined) {
        if (
            typeof record.question_event_id !== "string"
            || !QUESTION_EVENT_ID.test(record.question_event_id)
        ) {
            fail("question_event_id must be a UUID v4");
        }
        record.question_event_id = record.question_event_id.toLowerCase();
    }
    if (record.free_text !== undefined) {
        if (typeof record.free_text !== "string") {
            fail("free_text must be string");
        }
        if (record.free_text.length > 300) {
            record.free_text = record.free_text.slice(0, 300);
        }
        record.free_text = (record.free_text as string).replace(/\n+/g, " ");
    }
    if (typeof record.question_summary !== "string" || !record.question_summary.length) {
        fail("question_summary required");
    }
    if ((record.question_summary as string).length > 200) {
        record.question_summary = (record.question_summary as string).slice(0, 200);
    }
    if ((record.question_summary as string).includes("\n")) {
        record.question_summary = (record.question_summary as string).replace(/\n+/g, " ");
    }
    if (hasInjection(record.question_summary as string)) {
        fail("question_summary contains suspicious content, rejected");
    }
    if (
        record.category !== undefined
        && !ALLOWED_CATEGORIES.includes(record.category as string)
    ) {
        fail("invalid category");
    }
    if (record.door_type !== undefined && !ALLOWED_DOORS.includes(record.door_type as string)) {
        fail("invalid door_type");
    }
    if (record.options_count !== undefined) {
        const optionsCount = Number(record.options_count);
        if (!Number.isInteger(optionsCount) || optionsCount < 1 || optionsCount > 26) {
            fail("options_count must be integer in [1, 26]");
        }
        record.options_count = optionsCount;
    }
    if (typeof record.user_choice !== "string" || !record.user_choice.length) {
        fail("user_choice required");
    }
    if ((record.user_choice as string).length > 64) {
        record.user_choice = (record.user_choice as string).slice(0, 64);
    }
    record.user_choice = (record.user_choice as string).replace(/\n+/g, " ");
    if (record.recommended !== undefined) {
        if (typeof record.recommended !== "string") {
            fail("recommended must be string");
        }
        if (record.recommended.length > 64) {
            record.recommended = record.recommended.slice(0, 64);
        }
    }
    if (record.recommended !== undefined && record.user_choice !== undefined) {
        record.followed_recommendation = stripRec(record.user_choice) === stripRec(record.recommended);
    }
    if (record.session_id !== undefined) {
        if (typeof record.session_id !== "string") {
            fail("session_id must be string");
        }
        if (record.session_id.length > 64) {
            record.session_id = record.session_id.slice(0, 64);
        }
    }
    if (!record.ts) {
        record.ts = new Date().toISOString();
    }
    return record;
}

/**
 * 解析参数并写入当前项目的提问日志
 */
function main(): void {
    const input = process.argv[2] ?? "";
    let record: LogRecord;
    try {
        record = JSON.parse(input) as LogRecord;
    } catch {
        fail("invalid JSON");
    }
    if (typeof record !== "object" || record === null || Array.isArray(record)) {
        fail("record must be a JSON object");
    }

    const validated = validate(record);
    const slug = resolveSlug();
    const directory = `${stateRoot()}/projects/${slug}`;
    mkdirSync(directory, {recursive: true});
    const logFile = `${directory}/question-log.jsonl`;

    const duplicate = withFileLock(logFile, "parax-question-log", () => {
        if (
            isDuplicate(
                logFile,
                String(validated.source),
                validated.tool_use_id,
                validated.question_event_id,
            )
        ) {
            return true;
        }
        appendFileSync(logFile, `${JSON.stringify(validated)}\n`);
        return false;
    });
    if (duplicate) {
        process.stdout.write("DEDUP: skipped (duplicate question event)\n");
    }
}

if (import.meta.main) {
    main();
}
