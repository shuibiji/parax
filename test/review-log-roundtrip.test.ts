/**
 * @fileoverview 验证评审台账命令的写读往返和发现字段校验
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

// 仓库根目录与隔离主目录
const ROOT = join(import.meta.dir, "..");
let HOME = "";

/**
 * 调用评审台账写入命令
 * @param json 标准输入中的 JSON 正文
 * @returns 退出码和标准错误
 */
function write(json: string): {exitCode: number; stderr: string} {
    const process = Bun.spawnSync(["bun", "bin/parax-review-log.ts", "write"], {
        cwd: ROOT,
        env: {...globalThis.process.env, HOME},
        stdin: Buffer.from(json),
        stdout: "ignore",
        stderr: "pipe",
    });
    return {exitCode: process.exitCode, stderr: process.stderr.toString()};
}

/**
 * 调用评审台账读取命令
 * @returns 退出码和台账记录
 */
function read(): {exitCode: number; records: Array<Record<string, unknown>>} {
    const process = Bun.spawnSync(["bun", "bin/parax-review-log.ts", "read"], {
        cwd: ROOT,
        env: {...globalThis.process.env, HOME},
        stdout: "pipe",
        stderr: "ignore",
    });
    const output = process.stdout.toString();
    const records = JSON.parse(output.slice(0, output.indexOf("\n---HEAD---")));
    return {exitCode: process.exitCode, records};
}

beforeAll(() => {
    HOME = mkdtempSync(join(tmpdir(), "parax-revlog-test-"));
});

afterAll(() => {
    rmSync(HOME, {recursive: true, force: true});
});

describe("review-log write and read round trip", () => {
    test("reads back a record written through stdin with an inferred slug", () => {
        expect(write('{"type":"review","status":"clean","commit":"abc123"}').exitCode)
            .toBe(0);
        const {exitCode, records} = read();
        expect(exitCode).toBe(0);
        expect(records.length).toBe(1);
        expect(records[0]!.type).toBe("review");
    });

    test("appends repeated ship audits without identity deduplication", () => {
        const ship = JSON.stringify({
            type: "ship",
            plan: "tester-main-plan-20260821-000000.md",
            ts: "2026-08-21T00:00:00Z",
            status: "shipped",
            version: "0.1.0.0",
            commit: "appendcontract",
        });
        expect(write(ship).exitCode).toBe(0);
        expect(write(ship).exitCode).toBe(0);
        const records = read().records.filter((record) => record.commit === "appendcontract");
        expect(records).toHaveLength(2);
    });

    test("rejects a planning review without a plan basename", () => {
        const result = write('{"type":"plan-review","status":"issues_found"}');
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("requires a valid plan basename");
        expect(read().records.some((record) => record.type === "plan-review")).toBe(false);
    });

    test("rejects invalid JSON", () => {
        expect(write("not json").exitCode).toBe(1);
    });

    test("rejects empty stdin", () => {
        expect(write("").exitCode).toBe(1);
    });

    test("rejects a legacy positional slug for write", () => {
        const process = Bun.spawnSync(
            ["bun", "bin/parax-review-log.ts", "write", "some-slug"],
            {
                cwd: ROOT,
                env: {...globalThis.process.env, HOME},
                stdin: Buffer.from('{"type":"review"}'),
                stdout: "ignore",
                stderr: "ignore",
            },
        );
        expect(process.exitCode).toBe(1);
    });

    test("rejects a legacy positional slug for read", () => {
        const process = Bun.spawnSync(
            ["bun", "bin/parax-review-log.ts", "read", "some-slug"],
            {
                cwd: ROOT,
                env: {...globalThis.process.env, HOME},
                stdout: "ignore",
                stderr: "ignore",
            },
        );
        expect(process.exitCode).toBe(1);
    });

    test("rejects non-object records without polluting the ledger", () => {
        for (const invalid of ['"hello"', "[1,2]", "123", "null"]) {
            expect(write(invalid).exitCode).toBe(1);
        }
        const {records} = read();
        for (const record of records) {
            expect(typeof record).toBe("object");
            expect(Array.isArray(record)).toBe(false);
            expect(record).not.toBeNull();
        }
    });
});

describe("finding shapes consumed by cross-review deduplication", () => {
    /**
     * 构造带指定发现字段的评审记录
     * @param findings 发现字段
     * @returns 序列化后的评审记录
     */
    const record = (findings: unknown): string => JSON.stringify({
        type: "review",
        plan: "p.md",
        ts: "2026-08-01T00:00:00Z",
        status: "clean",
        commit: "abc1234",
        findings,
    });

    test("accepts a complete skipped finding", () => {
        expect(write(record([{
            fingerprint: "a.ts:1:null",
            action: "skipped",
            file: "a.ts",
            file_sha: "ce013625030ba8dba906f756967f9e9ca394464a",
            confidence: 7,
        }])).exitCode).toBe(0);
    });

    test("rejects a skipped finding without file_sha", () => {
        const result = write(record([{
            fingerprint: "a.ts:1:null",
            action: "skipped",
            file: "a.ts",
        }]));
        expect(result.exitCode, "Skipped finding without file_sha was accepted").not.toBe(0);
        expect(result.stderr).toContain("file_sha");
    });

    test("rejects a skipped finding without file", () => {
        const result = write(record([{fingerprint: "a.ts:1:null", action: "skipped"}]));
        expect(result.exitCode, "Skipped finding without file was accepted").not.toBe(0);
        expect(result.stderr).toContain("file");
    });

    test("rejects a skipped finding without fingerprint", () => {
        expect(write(record([{action: "skipped", file: "a.ts"}])).exitCode).not.toBe(0);
    });

    test("rejects empty and whitespace-only file values", () => {
        for (const invalid of ["", "   ", "\t"]) {
            expect(
                write(record([{
                    fingerprint: "a.ts:1:x",
                    action: "skipped",
                    file: invalid,
                }])).exitCode,
                `file=${JSON.stringify(invalid)} was accepted as non-empty`,
            ).not.toBe(0);
        }
    });

    test("rejects non-string file values", () => {
        for (const invalid of [null, 0, 42, {}, []]) {
            expect(
                write(record([{
                    fingerprint: "a.ts:1:x",
                    action: "skipped",
                    file: invalid,
                }])).exitCode,
                `file=${JSON.stringify(invalid)} was accepted as a string`,
            ).not.toBe(0);
        }
    });

    test("accepts fixed and auto-fixed findings without file", () => {
        for (const action of ["fixed", "auto-fixed"]) {
            expect(
                write(record([{fingerprint: "a.ts:1:x", action}])).exitCode,
                `${action} finding was incorrectly rejected`,
            ).toBe(0);
        }
    });

    test("accepts records without findings and with an empty findings array", () => {
        expect(write(JSON.stringify({
            type: "review",
            status: "clean",
            commit: "abc",
        })).exitCode).toBe(0);
        expect(write(record([])).exitCode).toBe(0);
    });

    test("rejects non-array findings", () => {
        expect(write(record({fingerprint: "x"})).exitCode).not.toBe(0);
        expect(write(record("nope")).exitCode).not.toBe(0);
    });

    test("accepts numeric findings from codex-review records", () => {
        expect(write(JSON.stringify({
            type: "codex-review",
            status: "clean",
            findings: 3,
        })).exitCode).toBe(0);
    });
});
