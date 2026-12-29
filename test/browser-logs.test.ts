/**
 * @fileoverview 验证浏览器持久日志的有界追加和诊断留存边界
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    lstatSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {appendBrowserLog, appendBrowserRuntimeLog} from "../lib/browser/browser-logs.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];

/**
 * 逐行解析浏览器 JSONL 日志
 * @param path 日志路径
 * @returns 日志记录
 */
function logRecords(path: string): Array<Record<string, unknown>> {
    return readFileSync(path, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
}

/**
 * 逐行取出浏览器守护进程日志的消息
 * @param path 日志路径
 * @returns 每行的消息
 */
function runtimeMessages(path: string): string[] {
    return readFileSync(path, "utf8").trimEnd().split("\n").map((line) => line.replace(/^\[[^\]]+\] /, ""));
}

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
    test("keeps complete recent JSONL within the 2 MiB limit", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-log-"));
        roots.push(root);
        const path = browserLogPath(root, "audit.jsonl");
        // 第 87 条累计 2,096,603 字节，第 88 条才超过 2 MiB
        for (let index = 0; index < 88; index++) {
            if (index === 87) {
                expect(logRecords(path)).toHaveLength(87);
            }
            appendBrowserLog(path, {
                timestamp: "2026-08-29T00:00:00.000Z",
                command: "state",
                status: "ok",
                durationMs: index,
                text: "x".repeat(24_000),
            });
        }

        const contents = readFileSync(path, "utf8");
        expect(Buffer.byteLength(contents)).toBeLessThanOrEqual(2 * 1024 * 1024);
        expect(contents.endsWith("\n")).toBe(true);
        expect(contents.endsWith("\n\n")).toBe(false);
        const records = logRecords(path);
        expect(records.at(-2)?.durationMs).toBe(86);
        expect(records.at(-1)?.durationMs).toBe(87);
        expect(records[0]!.durationMs).toBeGreaterThan(0);
        expect(lstatSync(join(root, "projects", "owner-repo", "browser")).mode & 0o077).toBe(0);
        expect(lstatSync(path).mode & 0o077).toBe(0);
    });

    test("rejects symlinks including dangling links without changing their targets", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-log-symlink-"));
        roots.push(root);
        const path = browserLogPath(root, "audit.jsonl");
        appendBrowserLog(path, {
            timestamp: "2026-08-29T00:00:00.000Z",
            command: "state",
            status: "ok",
            durationMs: 1,
        });
        const target = join(root, "target.jsonl");
        writeFileSync(target, readFileSync(path));
        rmSync(path);
        symlinkSync(target, path);
        const linked = readFileSync(target, "utf8");
        expect(() => appendBrowserLog(path, {
            timestamp: "2026-08-29T00:00:02.000Z",
            command: "state",
            status: "ok",
            durationMs: 3,
        })).toThrow(/regular file|symlink/i);
        expect(readFileSync(target, "utf8")).toBe(linked);
        rmSync(target);
        expect(() => appendBrowserLog(path, {
            timestamp: "2026-08-29T00:00:02.000Z",
            command: "state",
            status: "ok",
            durationMs: 3,
        })).toThrow(/regular file|symlink/i);
        expect(existsSync(target)).toBe(false);
    });

    test("writes the timestamp and message to the runtime log", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-runtime-log-"));
        roots.push(root);
        const path = browserLogPath(root, "browser.log");
        const start = Date.now();
        appendBrowserRuntimeLog(path, "stopped code=0");
        const end = Date.now();
        const line = readFileSync(path, "utf8");
        const timestamp = Date.parse(line.slice(1, 25));
        expect(timestamp).toBeGreaterThanOrEqual(start);
        expect(timestamp).toBeLessThanOrEqual(end);
        expect(line).toBe(`[${new Date(timestamp).toISOString()}] stopped code=0\n`);
    });

    test("trims the oldest browser runtime records within the fixed byte limit", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-runtime-trim-"));
        roots.push(root);
        const path = browserLogPath(root, "browser.log");
        // 第 19 条累计字节数超过 1 MB，仍低于 1 MiB
        for (let index = 0; index < 19; index++) {
            appendBrowserRuntimeLog(path, `event=${index} ${"x".repeat(55_000)}`);
        }
        expect(readFileSync(path).byteLength).toBeLessThanOrEqual(1_000_000);
        const messages = runtimeMessages(path);
        expect(messages.at(-2)).toBe(`event=17 ${"x".repeat(55_000)}`);
        expect(messages.at(-1)).toBe(`event=18 ${"x".repeat(55_000)}`);
        expect(messages[0]).toMatch(/^event=[1-9]\d* x{55000}$/);
    });

    test("appends complete records from concurrent writers", async () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-log-concurrent-"));
        roots.push(root);
        const path = browserLogPath(root, "console.jsonl");
        const runtimePath = browserLogPath(root, "browser.log");
        const workers = Array.from({length: 4}, (_, worker) => Bun.spawn({
            cmd: [
                "bun",
                "--eval",
                [
                    'import {appendBrowserLog, appendBrowserRuntimeLog} from "./lib/browser/browser-logs.ts";',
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
        const expected = workers.flatMap((_, worker) => Array.from({length: 20}, (_, index) => `${worker}-${index}`)).sort();
        expect(logRecords(path).map((record) => record.text).sort()).toEqual(expected);
        expect(runtimeMessages(runtimePath).sort()).toEqual(expected);
    });
});
