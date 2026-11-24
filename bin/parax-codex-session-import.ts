#!/usr/bin/env bun
/**
 * @fileoverview 从 Codex 会话补录问题与用户回答
 */
import {createHash} from "node:crypto";
import {existsSync, readFileSync, readdirSync, statSync} from "node:fs";
import {homedir} from "node:os";
import {basename, join} from "node:path";

import {resolveOptionKey} from "../lib/option-key.ts";
import {getQuestion} from "../scripts/question-registry.ts";

// 问题日志写入脚本
const QUESTION_LOG_BIN = join(import.meta.dir, "parax-question-log.ts");
// 稳定问题编号标记
const MARKER = /<parax-qid:([a-z0-9-]{1,64})>/i;
// 问题事件编号标记
const EVENT_MARKER = /<parax-qevent:([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})>/i;
// 决策题标题格式
const DECISION_HEADER = /^D\d+(?:\.(?:\d+|final|revise-[a-z0-9-]+))?\s*[—-]\s*(.+?)$/m;

/**
 * 会话文件选择模式
 */
type ImportMode =
    | {mode: "latest"}
    | {mode: "explicit"; path: string}
    | {mode: "since"; sinceMs: number}
    | {mode: "help"};

/**
 * 描述 Codex 会话导入参数的解析结果
 */
export type CodexSessionImportArgvResult =
    | {ok: true; value: ImportMode}
    | {ok: false; error: string};

/**
 * 解析 Codex 会话导入命令的完整参数
 *
 * @param argv 命令行参数
 * @returns 解析后的导入模式或错误
 */
export function parseCodexSessionImportArgv(
    argv: readonly string[],
): CodexSessionImportArgvResult {
    if (argv.length === 0) {
        return {ok: true, value: {mode: "latest"}};
    }
    const [first, second, ...rest] = argv;
    if (first === "--help" || first === "-h") {
        return argv.length === 1
            ? {ok: true, value: {mode: "help"}}
            : {ok: false, error: `${first} does not accept arguments`};
    }
    if (first === "--since") {
        if (!second || rest.length > 0) {
            return {ok: false, error: "--since requires exactly one ISO 8601 timestamp"};
        }
        const sinceMs = Date.parse(second);
        return Number.isFinite(sinceMs)
            ? {ok: true, value: {mode: "since", sinceMs}}
            : {ok: false, error: `invalid ISO 8601 timestamp: ${second}`};
    }
    if (first!.startsWith("-")) {
        return {ok: false, error: `unknown flag: ${first}`};
    }
    if (second !== undefined) {
        return {ok: false, error: "explicit mode accepts one session path"};
    }
    return {ok: true, value: {mode: "explicit", path: first!}};
}

// 命令行帮助文本
const HELP = `Usage:
  parax-codex-session-import.ts                   latest Codex session
  parax-codex-session-import.ts <rollout.jsonl>   one session file
  parax-codex-session-import.ts --since <iso>     sessions modified after <iso>
`;

/**
 * JSON 对象记录
 */
type JsonRecord = Record<string, unknown>;

/**
 * 会话事件及其原始行号
 */
type SessionEvent = {event: JsonRecord; index: number};

/**
 * 可写入问题日志的导入记录
 */
type ImportRecord = JsonRecord & {source: string; tool_use_id: string};

/**
 * 会话导入结果计数
 */
type ImportCounts = {imported: number; deduped: number; failed: number};

/**
 * 将未知值收窄为普通 JSON 对象
 *
 * @param value 待检查的值
 * @returns 普通对象；值不符合要求时返回 null
 */
function record(value: unknown): JsonRecord | null {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return null;
    }
    return value as JsonRecord;
}

/**
 * 递归收集会话目录中的 rollout 文件
 *
 * @param root 会话目录根路径
 * @returns 匹配的 JSONL 文件路径
 */
function rolloutFiles(root: string): string[] {
    if (!existsSync(root)) {
        return [];
    }
    const found: string[] = [];
    /**
     * 遍历一个会话子目录
     *
     * @param dir 待遍历目录
     */
    const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, {withFileTypes: true})) {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(path);
            } else if (entry.isFile() && entry.name.startsWith("rollout-") && entry.name.endsWith(".jsonl")) {
                found.push(path);
            }
        }
    };
    walk(root);
    return found;
}

/**
 * 按导入模式选择待处理的会话文件
 *
 * @param mode 导入模式
 * @param root 会话目录根路径
 * @returns 文件列表以及可选的选择错误
 */
function sessionFiles(mode: Exclude<ImportMode, {mode: "help"}>, root: string): {files: string[]; error?: string} {
    if (mode.mode === "explicit") {
        if (!existsSync(mode.path) || !statSync(mode.path).isFile()) {
            return {files: [], error: `file not found: ${mode.path}`};
        }
        return {files: [mode.path]};
    }
    const files = rolloutFiles(root)
        .map((path) => ({path, mtimeMs: statSync(path).mtimeMs}))
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (mode.mode === "latest") {
        return {files: files.length ? [files[0]!.path] : []};
    }
    return {files: files.filter((file) => file.mtimeMs > mode.sinceMs).map((file) => file.path)};
}

/**
 * 解析单个 rollout JSONL 会话
 *
 * @param path 会话文件路径
 * @returns 会话元数据和按原始行号记录的事件流
 */
function parseSession(path: string): {meta: JsonRecord | null; stream: SessionEvent[]} {
    const stream: SessionEvent[] = [];
    let meta: JsonRecord | null = null;
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
    for (let index = 0; index < lines.length; index++) {
        try {
            const event = record(JSON.parse(lines[index]!));
            if (!event) {
                continue;
            }
            if (event.type === "session_meta") {
                meta = record(event.payload);
            } else {
                stream.push({event, index});
            }
        } catch {
            // 跳过与问题恢复无关的损坏记录
        }
    }
    return {meta, stream};
}

/**
 * 提取代理消息文本
 *
 * @param event 会话事件
 * @returns 代理消息文本；事件类型不匹配时返回 null
 */
function agentText(event: JsonRecord): string | null {
    const payload = record(event.payload);
    if (
        event.type !== "event_msg"
        || payload?.type !== "agent_message"
        || typeof payload.message !== "string"
    ) {
        return null;
    }
    return payload.message;
}

/**
 * 提取并清理用户消息文本
 *
 * @param event 会话事件
 * @returns 用户消息文本；事件类型不匹配时返回 null
 */
function userText(event: JsonRecord): string | null {
    const payload = record(event.payload);
    if (
        event.type !== "event_msg"
        || payload?.type !== "user_message"
        || typeof payload.message !== "string"
    ) {
        return null;
    }
    return payload.message.trim();
}

/**
 * 从决策题面提取可选项
 *
 * @param text 决策题文本
 * @returns 选项字母、标签和推荐标记
 */
function optionsFrom(
    text: string,
): Array<{letter: string; label: string; recommended: boolean}> {
    return [...text.matchAll(/^([A-Z])\)\s+(.+?)\s*$/gm)].map((match) => {
        const raw = match[2]!.trim();
        const recommended = /\s+\(recommended\)$/i.test(raw);
        return {
            letter: match[1]!,
            label: raw.replace(/\s+\(recommended\)$/i, "").trim(),
            recommended,
        };
    });
}

/**
 * 将用户回答映射为选项标签
 *
 * @param answer 用户回答
 * @param options 可选项
 * @returns 截断后的选项标签或回答文本
 */
function selectedOption(
    answer: string,
    options: Array<{letter: string; label: string}>,
): string {
    const letter = /^\s*([A-Z])\b/.exec(answer)?.[1];
    if (letter) {
        const selected = options.find((option) => option.letter === letter);
        return (selected?.label ?? answer).slice(0, 64);
    }
    const lower = answer.toLowerCase();
    const selected = options.find((option) => lower.includes(option.label.toLowerCase().slice(0, 12)));
    return (selected?.label ?? answer).slice(0, 64);
}

/**
 * 从事件流配对决策题与后续用户回答
 *
 * @param stream 会话事件流
 * @param sessionId 会话编号
 * @returns 可写入问题日志的记录
 */
function questionRecords(stream: SessionEvent[], sessionId: string): ImportRecord[] {
    const questions: ImportRecord[] = [];
    for (let position = 0; position < stream.length; position++) {
        const current = stream[position]!;
        const text = agentText(current.event);
        if (!text) {
            continue;
        }
        const marker = MARKER.exec(text);
        const eventMarker = EVENT_MARKER.exec(text);
        const header = DECISION_HEADER.exec(text);
        if (!marker && !header) {
            continue;
        }

        let answer = "";
        for (let next = position + 1; next < stream.length; next++) {
            const candidate = userText(stream[next]!.event);
            if (candidate !== null) {
                answer = candidate;
                break;
            }
        }
        if (!answer) {
            continue;
        }

        const options = optionsFrom(text);
        const recommended = options.filter((option) => option.recommended);
        const normalizedId = marker?.[1]?.toLowerCase();
        // 带显示字母的本次选项，回答只有一个字母时按字母找选项
        const shown = options.map((option) => `${option.letter}) ${option.label}`);
        const keys = normalizedId ? getQuestion(normalizedId)?.options : undefined;
        /**
         * 把选中的选项文字换成登记键，对不上时保留原文
         * @param choice 选中的选项文字
         * @returns 登记键或原文
         */
        const keyOf = (choice: string): string => resolveOptionKey(keys, choice, shown) ?? choice;
        const firstLine = text.split("\n")[0]!
            .replace(MARKER, "")
            .replace(EVENT_MARKER, "")
            .trim();
        const rawSummary = String(header?.[1] ?? (firstLine || "Codex decision brief"));
        const summary = (rawSummary
            .replace(MARKER, "")
            .replace(EVENT_MARKER, "")
            .trim() || "Codex decision brief").slice(0, 200);
        const questionEventId = eventMarker?.[1]?.toLowerCase();
        const questionId = normalizedId ?? `hook-${createHash("sha1")
            .update(`codex::${summary}::${options.map((option) => option.label).sort().join("|")}`)
            .digest("hex").slice(0, 10)}`;
        const source = normalizedId ? "codex-import-marker" : "codex-import-pattern";

        questions.push({
            skill: "codex",
            question_id: questionId,
            question_summary: summary,
            options_count: options.length || 1,
            user_choice: keyOf(selectedOption(answer, options)),
            ...(recommended.length === 1 ? {recommended: keyOf(recommended[0]!.label.slice(0, 64))} : {}),
            source,
            session_id: sessionId,
            ...(questionEventId ? {question_event_id: questionEventId} : {}),
            tool_use_id: `codex:${sessionId}:${current.index}`.slice(0, 128),
            ...(typeof current.event.timestamp === "string" ? {ts: current.event.timestamp} : {}),
        });
    }
    return questions;
}

/**
 * 导入单个会话中的问题记录
 *
 * @param path 会话文件路径
 * @returns 导入、去重和失败数量
 */
function importSession(path: string): ImportCounts {
    let parsed: ReturnType<typeof parseSession>;
    try {
        parsed = parseSession(path);
    } catch (error) {
        process.stderr.write(`parax-codex-session-import: cannot read ${path}: ${String(error)}\n`);
        return {imported: 0, deduped: 0, failed: 1};
    }
    if (!parsed.meta) {
        process.stderr.write(`parax-codex-session-import: no session_meta in ${path}\n`);
        return {imported: 0, deduped: 0, failed: 1};
    }

    const rawSessionId = typeof parsed.meta.id === "string" ? parsed.meta.id : basename(path);
    const sessionId = rawSessionId.slice(0, 64);
    const rawCwd = typeof parsed.meta.cwd === "string" ? parsed.meta.cwd : "";
    const cwd = rawCwd && existsSync(rawCwd) && statSync(rawCwd).isDirectory()
        ? rawCwd
        : process.cwd();
    const counts: ImportCounts = {imported: 0, deduped: 0, failed: 0};

    for (const question of questionRecords(parsed.stream, sessionId)) {
        const result = Bun.spawnSync(
            [process.execPath, QUESTION_LOG_BIN, JSON.stringify(question)],
            {
                cwd,
                env: {...process.env, PARAX_PROJECT_SLUG: undefined},
                stdout: "pipe",
                stderr: "pipe",
            },
        );
        if (result.exitCode !== 0) {
            counts.failed++;
            process.stderr.write(
                result.stderr.toString()
                || `parax-codex-session-import: failed to write ${question.question_id}\n`,
            );
        } else if (result.stdout.toString().includes("DEDUP:")) {
            counts.deduped++;
        } else {
            counts.imported++;
        }
    }
    return counts;
}

/**
 * 执行会话选择、导入与结果汇总
 *
 * @returns 进程退出码
 */
function main(): number {
    const parsed = parseCodexSessionImportArgv(process.argv.slice(2));
    if (!parsed.ok) {
        process.stderr.write(`parax-codex-session-import: ${parsed.error}\n`);
        return 1;
    }
    if (parsed.value.mode === "help") {
        process.stdout.write(HELP);
        return 0;
    }

    const sessionsRoot = process.env.CODEX_SESSIONS_ROOT || join(homedir(), ".codex", "sessions");
    let selected: {files: string[]; error?: string};
    try {
        selected = sessionFiles(parsed.value, sessionsRoot);
    } catch (error) {
        process.stderr.write(`parax-codex-session-import: cannot scan ${sessionsRoot}: ${String(error)}\n`);
        return 1;
    }
    if (selected.error) {
        process.stderr.write(`parax-codex-session-import: ${selected.error}\n`);
        return 1;
    }
    if (selected.files.length === 0) {
        process.stdout.write(`NO_SESSIONS: ${sessionsRoot}\n`);
        return 0;
    }

    const total = selected.files.reduce<ImportCounts>((sum, path) => {
        const counts = importSession(path);
        return {
            imported: sum.imported + counts.imported,
            deduped: sum.deduped + counts.deduped,
            failed: sum.failed + counts.failed,
        };
    }, {imported: 0, deduped: 0, failed: 0});

    process.stdout.write(`IMPORTED: ${total.imported} events from ${selected.files.length} session(s)\n`);
    if (total.deduped > 0) {
        process.stdout.write(`DEDUP: ${total.deduped} existing event(s) skipped\n`);
    }
    if (total.failed > 0) {
        process.stderr.write(`parax-codex-session-import: ${total.failed} event(s) failed\n`);
        return 1;
    }
    return 0;
}

if (import.meta.main) {
    process.exit(main());
}
