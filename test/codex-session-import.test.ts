/**
 * @fileoverview 验证 Codex 会话补录命令和问题日志去重
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const BIN = join(ROOT, "bin", "parax-codex-session-import.ts");
const QUESTION_LOG_BIN = join(ROOT, "bin", "parax-question-log.ts");
const EVENT_ONE = "11111111-1111-4111-8111-111111111111";
const EVENT_TWO = "22222222-2222-4222-8222-222222222222";

let sandbox = "";
let home = "";
let stateRoot = "";
let sessionsRoot = "";
let fixtureCwd: string;

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-codex-import-"));
    home = join(sandbox, "home");
    stateRoot = join(sandbox, "state");
    sessionsRoot = join(sandbox, "sessions");
    fixtureCwd = join(sandbox, "codex-fixture-slug");
    for (const dir of [home, stateRoot, sessionsRoot, fixtureCwd]) {
        mkdirSync(dir, {recursive: true});
    }
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

/**
 * 写入合成 Codex 会话文件
 * @param events 会话事件
 * @param sessionId 会话标识
 * @returns 会话文件路径
 */
function writeSessionFile(events: Array<Record<string, unknown>>, sessionId = "sess-fixture"): string {
    const path = join(sessionsRoot, `rollout-${sessionId}.jsonl`);
    const meta = {
        timestamp: "2026-08-16T00:00:00.000Z",
        type: "session_meta",
        payload: {id: sessionId, cwd: fixtureCwd},
    };
    writeFileSync(path, [meta, ...events].map((event) => JSON.stringify(event)).join("\n") + "\n");
    return path;
}

/**
 * 构造 Codex 助手消息事件
 * @param text 消息正文
 * @returns 会话事件
 */
function agentMessage(text: string): Record<string, unknown> {
    return {
        timestamp: "2026-08-16T00:00:01.000Z",
        type: "event_msg",
        payload: {type: "agent_message", message: text},
    };
}

/**
 * 构造 Codex 用户消息事件
 * @param text 消息正文
 * @returns 会话事件
 */
function userMessage(text: string): Record<string, unknown> {
    return {
        timestamp: "2026-08-16T00:00:02.000Z",
        type: "event_msg",
        payload: {type: "user_message", message: text},
    };
}

/**
 * 执行 Codex 会话补录命令
 * @param args 命令参数
 * @param overrides 环境变量覆盖值
 * @param cwd 调用工作目录
 * @returns 子进程结果
 */
function runImport(args: string[], overrides: Record<string, string> = {}, cwd = ROOT): {stdout: string; stderr: string; exitCode: number} {
    const result = Bun.spawnSync([process.execPath, BIN, ...args], {
        cwd,
        env: {
            ...process.env,
            HOME: home,
            PARAX_STATE_ROOT: stateRoot,
            CODEX_SESSIONS_ROOT: sessionsRoot,
            ...overrides,
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
        exitCode: result.exitCode,
    };
}

/**
 * 执行问题日志写入命令
 * @param payload 问题日志载荷
 * @returns 子进程结果
 */
function runQuestionLog(payload: Record<string, unknown>): {stdout: string; stderr: string; exitCode: number} {
    const result = Bun.spawnSync([process.execPath, QUESTION_LOG_BIN, JSON.stringify(payload)], {
        cwd: fixtureCwd,
        env: {
            ...process.env,
            HOME: home,
            PARAX_STATE_ROOT: stateRoot,
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
        exitCode: result.exitCode,
    };
}

/**
 * 读取已补录的问题日志事件
 * @returns 问题日志事件
 */
function importedEvents(): Array<Record<string, unknown>> {
    const file = join(stateRoot, "projects", "codex-fixture-slug", "question-log.jsonl");
    if (!existsSync(file)) {
        return [];
    }
    return readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("marker-first import", () => {
    test("uses the embedded question id and pairs the next user answer", () => {
        const session = writeSessionFile([
            agentMessage(
                "D1 — Test\nELI10: choose\n<parax-qid:ship-test-failure-triage>\n" +
                "A) Fix now (recommended)\nB) Investigate\nC) Stop",
            ),
            userMessage("A"),
        ]);

        const result = runImport([session]);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain("IMPORTED: 1");
        expect(importedEvents()).toEqual([
            expect.objectContaining({
                source: "codex-import-marker",
                question_id: "ship-test-failure-triage",
                user_choice: "fix-now",
                recommended: "fix-now",
                session_id: "sess-fixture",
            }),
        ]);
    });

    test("keeps the shown text when the chosen option has no registered key", () => {
        const session = writeSessionFile([
            agentMessage(
                "D1 — Test\nELI10: choose\n<parax-qid:ship-test-failure-triage>\n" +
                "A) Fix now (recommended)\nB) Investigate\nC) Stop",
            ),
            userMessage("B"),
        ]);

        const result = runImport([session]);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(importedEvents()).toEqual([
            expect.objectContaining({
                question_id: "ship-test-failure-triage",
                user_choice: "Investigate",
                recommended: "fix-now",
            }),
        ]);
    });
});

describe("direct log and session recovery", () => {
    test("does not duplicate an event already written by the direct logger", () => {
        const direct = runQuestionLog({
            skill: "codex",
            question_id: "shared-question",
            question_summary: "Shared event",
            options_count: 2,
            user_choice: "Foo",
            source: "agent",
            question_event_id: EVENT_ONE,
        });
        expect(direct.exitCode, direct.stderr).toBe(0);

        const session = writeSessionFile([
            agentMessage(
                `D1 — Shared event <parax-qid:shared-question> <parax-qevent:${EVENT_ONE}>\nA) Foo\nB) Bar`,
            ),
            userMessage("A"),
        ]);
        const result = runImport([session]);

        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain("DEDUP: 1 existing event(s) skipped");
        expect(importedEvents()).toEqual([
            expect.objectContaining({
                source: "agent",
                question_id: "shared-question",
                question_event_id: EVENT_ONE,
            }),
        ]);
    });

    test("imports only the missing event when the same question is asked twice", () => {
        const direct = runQuestionLog({
            skill: "codex",
            question_id: "repeated-question",
            question_summary: "Repeated question",
            options_count: 2,
            user_choice: "Foo",
            source: "agent",
            question_event_id: EVENT_ONE,
        });
        expect(direct.exitCode, direct.stderr).toBe(0);

        const session = writeSessionFile([
            agentMessage(
                `D1 — Repeated question <parax-qid:repeated-question> <parax-qevent:${EVENT_ONE}>\nA) Foo\nB) Bar`,
            ),
            userMessage("A"),
            agentMessage(
                `D2 — Repeated question <parax-qid:repeated-question> <parax-qevent:${EVENT_TWO}>\nA) Foo\nB) Bar`,
            ),
            userMessage("B"),
        ]);
        const result = runImport([session]);

        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain("IMPORTED: 1");
        expect(result.stdout).toContain("DEDUP: 1 existing event(s) skipped");
        expect(importedEvents().map((event) => [event.question_event_id, event.user_choice])).toEqual([
            [EVENT_ONE, "Foo"],
            [EVENT_TWO, "Bar"],
        ]);
    });
});

describe("pattern fallback", () => {
    test("uses a hash id when a decision brief has no marker", () => {
        const session = writeSessionFile([
            agentMessage("D2 — Unmarked brief\nA) Foo (recommended)\nB) Bar"),
            userMessage("A"),
        ]);

        expect(runImport([session]).exitCode).toBe(0);
        const [event] = importedEvents();
        expect(event).toMatchObject({source: "codex-import-pattern", user_choice: "Foo"});
        expect(String(event!.question_id)).toMatch(/^hook-[a-f0-9]{10}$/);
    });
});

describe("session event pairing", () => {
    test("preserves the answer when its leading letter is not a shown option", () => {
        const session = writeSessionFile([
            agentMessage("D1 — Test <parax-qid:unmatched-answer>\nA) Foo\nB) Bar"),
            userMessage("Z - use a different approach"),
        ]);
        expect(runImport([session]).exitCode).toBe(0);
        expect(importedEvents()[0]?.user_choice).toBe("Z - use a different approach");
    });

    test("routes each session by its directory rather than the caller project override", () => {
        writeSessionFile([
            agentMessage("D1 — First <parax-qid:first-project>\nA) Foo\nB) Bar"),
            userMessage("A"),
        ], "first-session");
        fixtureCwd = join(sandbox, "other-project");
        mkdirSync(fixtureCwd);
        writeSessionFile([
            agentMessage("D1 — Other <parax-qid:other-project>\nA) Foo\nB) Bar"),
            userMessage("B"),
        ], "other-session");
        const result = runImport(["--since", "2000-01-01T00:00:00Z"], {PARAX_PROJECT_SLUG: "caller-project"});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(importedEvents()[0]?.question_id).toBe("first-project");
        const other = join(stateRoot, "projects", "other-project", "question-log.jsonl");
        expect(JSON.parse(readFileSync(other, "utf8")).question_id).toBe("other-project");
        expect(existsSync(join(stateRoot, "projects", "caller-project"))).toBe(false);
    });

    test("uses the caller directory when the recorded directory no longer exists", () => {
        fixtureCwd = join(sandbox, "removed-project");
        const session = writeSessionFile([
            agentMessage("D1 — Fallback <parax-qid:fallback-project>\nA) Foo\nB) Bar"),
            userMessage("B"),
        ]);
        const cwd = join(sandbox, "caller-project");
        mkdirSync(cwd);
        const result = runImport([session], {}, cwd);
        expect(result.exitCode, result.stderr).toBe(0);
        const file = join(stateRoot, "projects", "caller-project", "question-log.jsonl");
        expect(JSON.parse(readFileSync(file, "utf8")).question_id).toBe("fallback-project");
    });

    test("reports failure for a session without metadata", () => {
        const session = writeSessionFile([
            agentMessage("D1 — Missing metadata <parax-qid:missing-meta>\nA) Foo\nB) Bar"),
            userMessage("B"),
        ]);
        writeFileSync(session, readFileSync(session, "utf8").split("\n").slice(1).join("\n"));
        const result = runImport([session]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("no session_meta");
        expect(result.stderr).toContain("1 event(s) failed");
        expect(result.stdout).toContain("IMPORTED: 0");
        expect(importedEvents()).toEqual([]);
    });

    test("keeps imported records when another session lacks metadata", () => {
        writeSessionFile([
            agentMessage("D1 — Valid session <parax-qid:valid-session>\nA) Foo\nB) Bar"),
            userMessage("A"),
        ], "valid-session");
        const invalid = writeSessionFile([
            agentMessage("D1 — Missing metadata <parax-qid:missing-meta>\nA) Foo\nB) Bar"),
            userMessage("B"),
        ], "missing-meta");
        writeFileSync(invalid, readFileSync(invalid, "utf8").split("\n").slice(1).join("\n"));
        const result = runImport(["--since", "2000-01-01T00:00:00Z"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("1 event(s) failed");
        expect(result.stdout).toContain("IMPORTED: 1 events from 2 session(s)");
        expect(importedEvents().map((event) => event.question_id)).toEqual(["valid-session"]);
    });

    test("ignores sessions with no decision brief", () => {
        const session = writeSessionFile([agentMessage("Work completed without a question.")]);
        const result = runImport([session]);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain("IMPORTED: 0");
        expect(importedEvents()).toEqual([]);
    });

    test("ignores a marked question with no later user answer", () => {
        const session = writeSessionFile([
            agentMessage("D1 — Question <parax-qid:test-question>\nA) Foo\nB) Bar"),
        ]);
        expect(runImport([session]).exitCode).toBe(0);
        expect(importedEvents()).toEqual([]);
    });

    test("leaves a question unanswered when the next user message is blank", () => {
        const session = writeSessionFile([
            agentMessage("D1 — Question <parax-qid:test-question>\nA) Foo\nB) Bar"),
            userMessage(" "),
            userMessage("B"),
        ]);
        expect(runImport([session]).exitCode).toBe(0);
        expect(importedEvents()).toEqual([]);
    });

    test("imports two question-answer pairs in order", () => {
        const session = writeSessionFile([
            agentMessage("D1 — First <parax-qid:first-question>\nA) Foo (recommended)\nB) Bar"),
            userMessage("A"),
            agentMessage("D2 — Second <parax-qid:second-question>\nA) Baz (recommended)\nB) Qux"),
            userMessage("B"),
        ]);
        expect(runImport([session]).exitCode).toBe(0);
        expect(importedEvents().map((event) => [event.question_id, event.user_choice])).toEqual([
            ["first-question", "Foo"],
            ["second-question", "Qux"],
        ]);
    });

    test("maps a leading option letter even when the answer includes an explanation", () => {
        const session = writeSessionFile([
            agentMessage("D1 — Test <parax-qid:explained-answer>\nA) Foo\nB) Bar\nC) Baz"),
            userMessage("B - this is the right tradeoff"),
        ]);
        expect(runImport([session]).exitCode).toBe(0);
        expect(importedEvents()[0]).toMatchObject({
            question_summary: "Test",
            user_choice: "Bar",
        });
    });

    test("keeps a free-text answer that starts with a lowercase letter", () => {
        const session = writeSessionFile([
            agentMessage("D1 — Test <parax-qid:lowercase-answer>\nA) Foo\nB) Bar"),
            userMessage("a different approach"),
        ]);
        expect(runImport([session]).exitCode).toBe(0);
        expect(importedEvents()[0]).toMatchObject({user_choice: "a different approach"});
    });

    test("rerunning the importer does not duplicate the same session event", () => {
        const session = writeSessionFile([
            agentMessage("D1 — Test <parax-qid:dedup-question>\nA) Foo\nB) Bar"),
            userMessage("A"),
        ]);
        expect(runImport([session]).exitCode).toBe(0);
        expect(runImport([session]).exitCode).toBe(0);
        expect(importedEvents()).toHaveLength(1);
    });
});

describe("default session selection", () => {
    test("without arguments imports only the newest session", () => {
        const oldSession = writeSessionFile([
            agentMessage("D1 — Old <parax-qid:old-question>\nA) Foo\nB) Bar"),
            userMessage("A"),
        ], "sess-old");
        const newSession = writeSessionFile([
            agentMessage("D1 — New <parax-qid:new-question>\nA) Baz\nB) Qux"),
            userMessage("B"),
        ], "sess-new");
        utimesSync(oldSession, new Date("2026-08-14T00:00:00Z"), new Date("2026-08-14T00:00:00Z"));
        utimesSync(newSession, new Date("2026-08-16T00:00:00Z"), new Date("2026-08-16T00:00:00Z"));

        expect(runImport([]).exitCode).toBe(0);
        expect(importedEvents().map((event) => event.question_id)).toEqual(["new-question"]);
    });

    test("--since imports every session newer than the cutoff", () => {
        const oldSession = writeSessionFile([
            agentMessage("D1 — Old <parax-qid:old-question>\nA) Foo\nB) Bar"),
            userMessage("A"),
        ], "sess-old");
        const newSession = writeSessionFile([
            agentMessage("D1 — New <parax-qid:new-question>\nA) Baz\nB) Qux"),
            userMessage("B"),
        ], "sess-new");
        utimesSync(oldSession, new Date("2026-08-14T00:00:00Z"), new Date("2026-08-14T00:00:00Z"));
        utimesSync(newSession, new Date("2026-08-16T00:00:00Z"), new Date("2026-08-16T00:00:00Z"));

        const result = runImport(["--since", "2026-08-15T00:00:00Z"]);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain("from 1 session(s)");
        expect(importedEvents().map((event) => event.question_id)).toEqual(["new-question"]);
    });

    test("returns NO_SESSIONS when the Codex sessions directory is empty", () => {
        const result = runImport([]);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain("NO_SESSIONS");
        expect(importedEvents()).toEqual([]);
    });
});
