#!/usr/bin/env bun
/**
 * @fileoverview 从 Codex rollout JSONL 会话中补录问题与用户回答。
 * 优先读取 <parax-qid:...> 稳定编号；没有标记时用决策题面和选项生成 hash 编号。
 */
import {createHash} from "node:crypto";
import {existsSync, readFileSync, readdirSync, statSync} from "node:fs";
import {homedir} from "node:os";
import {basename, join} from "node:path";

const QUESTION_LOG_BIN = join(import.meta.dir, "parax-question-log.ts");
const MARKER = /<parax-qid:([a-z0-9-]{1,64})>/i;
const EVENT_MARKER = /<parax-qevent:([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})>/i;
const DECISION_HEADER = /^D\d+(?:\.(?:\d+|final|revise-[a-z0-9-]+))?\s*[—-]\s*(.+?)$/m;

type ImportMode =
    | {mode: "latest"}
    | {mode: "explicit"; path: string}
    | {mode: "since"; sinceMs: number}
    | {mode: "help"};

export type CodexSessionImportArgvResult =
    | {ok: true; value: ImportMode}
    | {ok: false; error: string};

export function parseCodexSessionImportArgv(argv: readonly string[]): CodexSessionImportArgvResult {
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

const HELP = `Usage:
  parax-codex-session-import.ts                   latest Codex session
  parax-codex-session-import.ts <rollout.jsonl>   one session file
  parax-codex-session-import.ts --since <iso>     sessions modified after <iso>
`;

type JsonRecord = Record<string, unknown>;
type SessionEvent = {event: JsonRecord; index: number};
type ImportRecord = JsonRecord & {source: string; tool_use_id: string};
type ImportCounts = {imported: number; deduped: number; failed: number};

function record(value: unknown): JsonRecord | null {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? value as JsonRecord
        : null;
}

function rolloutFiles(root: string): string[] {
    if (!existsSync(root)) {
        return [];
    }
    const found: string[] = [];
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

function sessionFiles(mode: ImportMode, root: string): {files: string[]; error?: string} {
    if (mode.mode === "explicit") {
        if (!existsSync(mode.path) || !statSync(mode.path).isFile()) {
            return {files: [], error: `file not found: ${mode.path}`};
        }
        return {files: [mode.path]};
    }
    if (mode.mode === "help") {
        return {files: []};
    }
    const files = rolloutFiles(root)
        .map((path) => ({path, mtimeMs: statSync(path).mtimeMs}))
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (mode.mode === "latest") {
        return {files: files.length ? [files[0]!.path] : []};
    }
    return {files: files.filter((file) => file.mtimeMs > mode.sinceMs).map((file) => file.path)};
}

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
            // Malformed JSONL rows are unrelated to question recovery and are skipped.
        }
    }
    return {meta, stream};
}

function agentText(event: JsonRecord): string | null {
    const payload = record(event.payload);
    return event.type === "event_msg" && payload?.type === "agent_message" && typeof payload.message === "string"
        ? payload.message
        : null;
}

function userText(event: JsonRecord): string | null {
    const payload = record(event.payload);
    return event.type === "event_msg" && payload?.type === "user_message" && typeof payload.message === "string"
        ? payload.message.trim()
        : null;
}

function optionsFrom(text: string): Array<{letter: string; label: string; recommended: boolean}> {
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

function selectedOption(answer: string, options: Array<{letter: string; label: string}>): string {
    const letter = /^\s*([A-Z])\b/i.exec(answer)?.[1]?.toUpperCase();
    if (letter) {
        const selected = options.find((option) => option.letter === letter);
        return (selected?.label ?? letter).slice(0, 64);
    }
    const lower = answer.toLowerCase();
    const selected = options.find((option) => lower.includes(option.label.toLowerCase().slice(0, 12)));
    return (selected?.label ?? answer).slice(0, 64);
}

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
            if (candidate) {
                answer = candidate;
                break;
            }
        }
        if (!answer) {
            continue;
        }

        const options = optionsFrom(text);
        const recommended = options.filter((option) => option.recommended);
        const firstLine = text.split("\n")[0]!
            .replace(MARKER, "")
            .replace(EVENT_MARKER, "")
            .trim();
        const rawSummary = String(header?.[1] ?? (firstLine || "Codex decision brief"));
        const summary = (rawSummary
            .replace(MARKER, "")
            .replace(EVENT_MARKER, "")
            .trim() || "Codex decision brief").slice(0, 200);
        const normalizedId = marker?.[1]?.toLowerCase();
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
            user_choice: selectedOption(answer, options),
            ...(recommended.length === 1 ? {recommended: recommended[0]!.label.slice(0, 64)} : {}),
            source,
            session_id: sessionId,
            ...(questionEventId ? {question_event_id: questionEventId} : {}),
            tool_use_id: `codex:${sessionId}:${current.index}`.slice(0, 128),
            ...(typeof current.event.timestamp === "string" ? {ts: current.event.timestamp} : {}),
        });
    }
    return questions;
}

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
        return {imported: 0, deduped: 0, failed: 0};
    }

    const rawSessionId = typeof parsed.meta.id === "string" ? parsed.meta.id : basename(path);
    const sessionId = rawSessionId.slice(0, 64);
    const rawCwd = typeof parsed.meta.cwd === "string" ? parsed.meta.cwd : "";
    const cwd = rawCwd && existsSync(rawCwd) && statSync(rawCwd).isDirectory() ? rawCwd : process.cwd();
    const counts: ImportCounts = {imported: 0, deduped: 0, failed: 0};

    for (const question of questionRecords(parsed.stream, sessionId)) {
        const result = Bun.spawnSync([process.execPath, QUESTION_LOG_BIN, JSON.stringify(question)], {
            cwd,
            env: process.env,
            stdout: "pipe",
            stderr: "pipe",
        });
        if (result.exitCode !== 0) {
            counts.failed++;
            process.stderr.write(result.stderr.toString() || `parax-codex-session-import: failed to write ${question.question_id}\n`);
        } else if (result.stdout.toString().includes("DEDUP:")) {
            counts.deduped++;
        } else {
            counts.imported++;
        }
    }
    return counts;
}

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
