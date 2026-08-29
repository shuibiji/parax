/**
 * @fileoverview 验证浏览器持久日志的固定结构、事务写入和诊断留存边界
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    lstatSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    appendBrowserLog,
    appendBrowserRuntimeLog,
    readBrowserLog,
    readBrowserRuntimeLog,
} from "../lib/browser-logs.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];

/**
 * 创建符合项目状态目录合同的浏览器日志路径
 * @param root 测试状态根目录
 * @param name 固定日志文件名
 * @returns 浏览器日志绝对路径
 */
function browserLogPath(root: string, name: string): string {
    return join(root, "projects", "owner-repo", "browser", name);
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Browser persistent logs", () => {
    test("keeps canonical recent JSONL within the configured byte limit", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-log-"));
        roots.push(root);
        const path = browserLogPath(root, "audit.jsonl");
        for (let index = 0; index < 100; index++) {
            appendBrowserLog(path, {
                timestamp: "2026-08-29T00:00:00.000Z",
                command: "state",
                status: "ok",
                durationMs: index,
            }, 512);
        }

        const contents = readFileSync(path, "utf8");
        expect(Buffer.byteLength(contents)).toBeLessThanOrEqual(512);
        expect(contents.endsWith("\n")).toBe(true);
        expect(contents.endsWith("\n\n")).toBe(false);
        const records = readBrowserLog(path)!;
        expect(records.at(-1)?.durationMs).toBe(99);
        expect(records[0]!.durationMs).toBeGreaterThan(0);
        expect(lstatSync(join(root, "projects", "owner-repo", "browser")).mode & 0o077).toBe(0);
        expect(lstatSync(path).mode & 0o077).toBe(0);
    });

    test("writes every log type with fixed field order and canonical nested records", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-log-canonical-"));
        roots.push(root);
        const consolePath = browserLogPath(root, "console.jsonl");
        const networkPath = browserLogPath(root, "network.jsonl");
        const dialogPath = browserLogPath(root, "dialog.jsonl");
        const auditPath = browserLogPath(root, "audit.jsonl");

        appendBrowserLog(consolePath, {
            text: "ready",
            timestamp: "2026-08-29T00:00:00.000Z",
            type: "log",
        });
        appendBrowserLog(networkPath, {
            entry: {
                headers: {zeta: "2", accept: "*/*"},
                url: "https://example.test/",
                method: "GET",
            },
            timestamp: "2026-08-29T00:00:00.000Z",
        });
        appendBrowserLog(dialogPath, {
            action: "dismissed-default",
            message: "Ready",
            type: "alert",
            timestamp: "2026-08-29T00:00:00.000Z",
        });
        appendBrowserLog(auditPath, {
            error: "failed",
            durationMs: 1,
            status: "error",
            command: "state",
            timestamp: "2026-08-29T00:00:00.000Z",
        });

        expect(readFileSync(consolePath, "utf8")).toBe(
            '{"timestamp":"2026-08-29T00:00:00.000Z","type":"log","text":"ready"}\n',
        );
        expect(readFileSync(networkPath, "utf8")).toBe(
            '{"timestamp":"2026-08-29T00:00:00.000Z","entry":{"method":"GET","url":"https://example.test/","headers":{"accept":"*/*","zeta":"2"}}}\n',
        );
        expect(readFileSync(dialogPath, "utf8")).toBe(
            '{"timestamp":"2026-08-29T00:00:00.000Z","type":"alert","message":"Ready","action":"dismissed-default"}\n',
        );
        expect(readFileSync(auditPath, "utf8")).toBe(
            '{"timestamp":"2026-08-29T00:00:00.000Z","command":"state","status":"error","durationMs":1,"error":"failed"}\n',
        );
    });

    test("returns null only for an absent optional log and rejects malformed existing bytes", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-log-read-"));
        roots.push(root);
        const path = browserLogPath(root, "audit.jsonl");
        expect(readBrowserLog(path)).toBeNull();
        appendBrowserLog(path, {
            timestamp: "2026-08-29T00:00:00.000Z",
            command: "state",
            status: "ok",
            durationMs: 1,
        });

        const valid = '{"timestamp":"2026-08-29T00:00:00.000Z","command":"state","status":"ok","durationMs":1}\n';
        const mutations = [
            {label: "empty", content: ""},
            {label: "missing-final-newline", content: valid.slice(0, -1)},
            {label: "extra-final-newline", content: `${valid}\n`},
            {label: "crlf", content: valid.replace("\n", "\r\n")},
            {
                label: "field-order",
                content: '{"command":"state","timestamp":"2026-08-29T00:00:00.000Z","status":"ok","durationMs":1}\n',
            },
            {label: "invalid-json", content: "{not-json}\n"},
        ];
        const accepted: string[] = [];
        for (const mutation of mutations) {
            writeFileSync(path, mutation.content);
            try {
                readBrowserLog(path);
                accepted.push(mutation.label);
            } catch {
                // 非规范的已存在日志必须拒绝
            }
            const before = readFileSync(path, "utf8");
            expect(() => appendBrowserLog(path, {
                timestamp: "2026-08-29T00:00:01.000Z",
                command: "state",
                status: "ok",
                durationMs: 2,
            })).toThrow(/log|JSON|canonical|newline|empty/i);
            expect(readFileSync(path, "utf8")).toBe(before);
        }
        expect(accepted).toEqual([]);
    });

    test("rejects malformed records and paths without changing stored bytes", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-log-schema-"));
        roots.push(root);
        const path = browserLogPath(root, "audit.jsonl");
        appendBrowserLog(path, {
            timestamp: "2026-08-29T00:00:00.000Z",
            command: "state",
            status: "ok",
            durationMs: 1,
        });
        const before = readFileSync(path, "utf8");

        expect(() => appendBrowserLog(path, {
            timestamp: "2026-08-29T00:00:00.000Z",
            command: "state",
            status: "ok",
            durationMs: 1,
            error: "contradictory",
        })).toThrow(/schema/i);
        expect(readFileSync(path, "utf8")).toBe(before);
        expect(() => appendBrowserLog(join(root, "browser", "audit.jsonl"), {
            timestamp: "2026-08-29T00:00:00.000Z",
            command: "state",
            status: "ok",
            durationMs: 1,
        })).toThrow(/path/i);
        expect(() => appendBrowserLog(browserLogPath(root, "unknown.jsonl"), {
            timestamp: "2026-08-29T00:00:00.000Z",
            command: "state",
            status: "ok",
            durationMs: 1,
        })).toThrow(/path|name/i);
    });

    test("rejects symlinked logs and removes interrupted atomic temporary files", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-log-symlink-"));
        roots.push(root);
        const path = browserLogPath(root, "audit.jsonl");
        appendBrowserLog(path, {
            timestamp: "2026-08-29T00:00:00.000Z",
            command: "state",
            status: "ok",
            durationMs: 1,
        });
        const temporary = `${path}.123.123e4567-e89b-42d3-a456-426614174000.tmp`;
        writeFileSync(temporary, "partial");
        appendBrowserLog(path, {
            timestamp: "2026-08-29T00:00:01.000Z",
            command: "state",
            status: "ok",
            durationMs: 2,
        });
        expect(() => lstatSync(temporary)).toThrow();

        const target = join(root, "target.jsonl");
        writeFileSync(target, readFileSync(path));
        rmSync(path);
        symlinkSync(target, path);
        expect(() => readBrowserLog(path)).toThrow(/regular file|symlink/i);
        rmSync(target);
        expect(() => readBrowserLog(path)).toThrow(/regular file|symlink/i);
        expect(() => appendBrowserLog(path, {
            timestamp: "2026-08-29T00:00:02.000Z",
            command: "state",
            status: "ok",
            durationMs: 3,
        })).toThrow(/regular file|symlink/i);
    });

    test("writes and strictly reads the fixed record-only browser runtime log", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-runtime-log-"));
        roots.push(root);
        const path = browserLogPath(root, "browser.log");
        const now = (): Date => new Date("2026-08-29T00:00:00.000Z");
        expect(readBrowserRuntimeLog(path)).toBeNull();
        appendBrowserRuntimeLog(path, "stopped code=0", {now});
        expect(readFileSync(path, "utf8")).toBe(
            "[2026-08-29T00:00:00.000Z] stopped code=0\n",
        );
        expect(readBrowserRuntimeLog(path)).toEqual([{
            timestamp: "2026-08-29T00:00:00.000Z",
            message: "stopped code=0",
        }]);
        expect(() => appendBrowserRuntimeLog(path, "line\nbreak", {now})).toThrow(/message/i);
        expect(() => appendBrowserRuntimeLog(
            browserLogPath(root, "browser.log.1"),
            "stopped code=0",
            {now},
        )).toThrow(/path/i);

        const valid = readFileSync(path, "utf8");
        for (const mutation of [
            valid.slice(0, -1),
            `${valid}\n`,
            valid.replace("\n", "\r\n"),
            "not-a-runtime-log\n",
        ]) {
            writeFileSync(path, mutation);
            expect(() => readBrowserRuntimeLog(path)).toThrow(/log|canonical|newline|text|timestamp/i);
            expect(() => appendBrowserRuntimeLog(path, "stopped code=1", {now})).toThrow();
            expect(readFileSync(path, "utf8")).toBe(mutation);
        }
    });

    test("trims the oldest browser runtime records within the fixed byte limit", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-runtime-trim-"));
        roots.push(root);
        const path = browserLogPath(root, "browser.log");
        for (let index = 0; index < 20; index++) {
            appendBrowserRuntimeLog(path, `event=${index}`, {
                maxBytes: 256,
                now: () => new Date("2026-08-29T00:00:00.000Z"),
            });
        }
        expect(readFileSync(path).byteLength).toBeLessThanOrEqual(256);
        const records = readBrowserRuntimeLog(path)!;
        expect(records.at(-1)?.message).toBe("event=19");
        expect(records[0]?.message).not.toBe("event=0");
    });

    test("serializes concurrent writers without losing complete records", async () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-log-concurrent-"));
        roots.push(root);
        const path = browserLogPath(root, "console.jsonl");
        const runtimePath = browserLogPath(root, "browser.log");
        const workers = Array.from({length: 4}, (_, worker) => Bun.spawn({
            cmd: [
                "bun",
                "--eval",
                [
                    'import {appendBrowserLog, appendBrowserRuntimeLog} from "./lib/browser-logs.ts";',
                    "for (let index = 0; index < 20; index++) {",
                    "appendBrowserLog(process.env.LOG_PATH, {",
                    'timestamp: "2026-08-29T00:00:00.000Z",',
                    'type: "log",',
                    "text: `${process.env.WORKER}-${index}`,",
                    "});",
                    "appendBrowserRuntimeLog(process.env.RUNTIME_LOG_PATH, `${process.env.WORKER}-${index}`);",
                    "}",
                ].join(""),
            ],
            cwd: ROOT,
            env: {
                ...process.env,
                LOG_PATH: path,
                RUNTIME_LOG_PATH: runtimePath,
                WORKER: String(worker),
            },
            stdout: "pipe",
            stderr: "pipe",
        }));
        const exits = await Promise.all(workers.map((worker) => worker.exited));
        expect(exits).toEqual([0, 0, 0, 0]);
        const records = readBrowserLog(path)!;
        expect(records).toHaveLength(80);
        expect(new Set(records.map((record) => record.text)).size).toBe(80);
        const runtimeRecords = readBrowserRuntimeLog(runtimePath)!;
        expect(runtimeRecords).toHaveLength(80);
        expect(new Set(runtimeRecords.map((record) => record.message)).size).toBe(80);
    });
});
