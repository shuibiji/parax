/**
 * @fileoverview parax-review-log.ts 写读往返契约(此前零测试)。
 * 黑盒起子进程:write 从 stdin 读 JSON、slug 工具自算(不传);read 无参、slug 自算。
 * 验证写进去的记录能原样读回,且新接口拒绝残留位置参数(自算后不接受 slug 参数)。
 * HOME 沙箱化:~/.parax 经 homedir() 解析到临时目录,不碰真实账本。
 */
import {describe, test, expect, beforeAll, afterAll} from "bun:test";
import {mkdtempSync, rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";

const ROOT = join(import.meta.dir, "..");
let HOME = "";

function write(json: string): {exitCode: number} {
    const p = Bun.spawnSync(["bun", "bin/parax-review-log.ts", "write"], {
        cwd: ROOT,
        env: {...process.env, HOME},
        stdin: Buffer.from(json),
        stdout: "ignore",
        stderr: "ignore",
    });
    return {exitCode: p.exitCode};
}

function read(): {exitCode: number; records: Array<Record<string, unknown>>} {
    const p = Bun.spawnSync(["bun", "bin/parax-review-log.ts", "read"], {
        cwd: ROOT,
        env: {...process.env, HOME},
        stdout: "pipe",
        stderr: "ignore",
    });
    // read 输出是 JSON 数组 + "\n---HEAD---\n" + HEAD。取 marker 前的数组。
    const out = p.stdout.toString();
    const records = JSON.parse(out.slice(0, out.indexOf("\n---HEAD---")));
    return {exitCode: p.exitCode, records};
}

beforeAll(() => {
    HOME = mkdtempSync(join(tmpdir(), "parax-revlog-test-"));
});
afterAll(() => {
    rmSync(HOME, {recursive: true, force: true});
});

describe("review-log 写读往返", () => {
    test("write(stdin) → read 原样取回,slug 工具自算", () => {
        expect(write('{"type":"review","status":"clean","commit":"abc123"}').exitCode).toBe(0);
        expect(write('{"type":"plan-review","status":"issues_found"}').exitCode).toBe(0);
        const {exitCode, records} = read();
        expect(exitCode).toBe(0);
        expect(records.length).toBe(2);
        expect(records[0]!.type).toBe("review");
        expect(records[1]!.type).toBe("plan-review");
    });

    test("write 非法 JSON 被拒", () => {
        expect(write("not json").exitCode).toBe(1);
    });

    test("write 空 stdin 被拒", () => {
        expect(write("").exitCode).toBe(1);
    });

    test("write 残留位置参数(旧写法传 slug)被拒", () => {
        const p = Bun.spawnSync(["bun", "bin/parax-review-log.ts", "write", "some-slug"], {
            cwd: ROOT,
            env: {...process.env, HOME},
            stdin: Buffer.from('{"type":"review"}'),
            stdout: "ignore",
            stderr: "ignore",
        });
        expect(p.exitCode).toBe(1);
    });

    test("read 残留位置参数被拒", () => {
        const p = Bun.spawnSync(["bun", "bin/parax-review-log.ts", "read", "some-slug"], {
            cwd: ROOT,
            env: {...process.env, HOME},
            stdout: "ignore",
            stderr: "ignore",
        });
        expect(p.exitCode).toBe(1);
    });

    // 回归守卫:此前 write 只验 JSON 语法,appendJsonl 对字符串/数组/数字/null 照单全收 →
    // exit 0 且把非记录垃圾写进账本,下游读回来 rec.type 全是 undefined。
    test("非对象记录(字符串/数组/数字/null)被拒,不得混进账本", () => {
        for (const bad of ['"hello"', "[1,2]", "123", "null"]) {
            expect(write(bad).exitCode).toBe(1);
        }
        // 账本里只应有前面测试写入的合法对象,没有任何非对象行
        const {records} = read();
        for (const r of records) {
            expect(typeof r).toBe("object");
            expect(Array.isArray(r)).toBe(false);
            expect(r).not.toBeNull();
        }
    });
});
