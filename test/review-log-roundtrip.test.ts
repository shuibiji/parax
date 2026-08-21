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

function write(json: string): {exitCode: number; stderr: string} {
    const p = Bun.spawnSync(["bun", "bin/parax-review-log.ts", "write"], {
        cwd: ROOT,
        env: {...process.env, HOME},
        stdin: Buffer.from(json),
        stdout: "ignore",
        stderr: "pipe",
    });
    return {exitCode: p.exitCode, stderr: p.stderr.toString()};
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
        const {exitCode, records} = read();
        expect(exitCode).toBe(0);
        expect(records.length).toBe(1);
        expect(records[0]!.type).toBe("review");
    });

    test("write appends repeated ship audits without identity deduplication", () => {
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

    test("新规划评审没有 plan 时拒绝写入", () => {
        const result = write('{"type":"plan-review","status":"issues_found"}');
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("requires a valid plan basename");
        expect(read().records.some((record) => record.type === "plan-review")).toBe(false);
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

/**
 * findings 里每条的形状。**去重完全靠它**：下一轮只收 `action:"skipped"` 且
 * `fingerprint` 与 `file` 都非空的条目（`scripts/resolvers/gen-review-cross-dedup.ts`）。
 * 少写一个字段，这条记录下一轮被静默丢掉 —— 用户说过"不用管"的问题会再冒出来。
 *
 * ## 为什么要在写入端拦
 *
 * 散文里已经写明"这几项不是可选的"，但**散文拦不住**：这个 CLI 从前只验最外层是不是
 * JSON 对象，里面有什么一概不看。上游 gstack 的 `bin/gstack-review-log` 同样只验
 * JSON —— 两边都没做，所以这是往前走一步，不是抄它。
 *
 * ## 拦的边界（拦过头比不拦更糟）
 *
 * 拦掉整条评审记录，会让 /ship 的放行判断读不到这次评审 —— 那比"下次多问一遍"严重
 * 得多。所以只在**能明确指出哪条 finding 坏了**时拒绝，且：
 *  - 没有 findings 字段 → 放行（很多记录本来就不带）
 *  - findings 是空数组 → 放行
 *  - fixed / auto-fixed 条目缺 file → 放行（去重根本不读它们）
 * 只有 `action:"skipped"` 却缺 fingerprint/file 的，才是"写了等于没写"，必须拦。
 */
describe("findings 条目形状：去重读得到才算写成功", () => {
    const rec = (findings: unknown): string => JSON.stringify({
        type: "review", plan: "p.md", ts: "2026-08-01T00:00:00Z",
        status: "clean", commit: "abc1234", findings,
    });

    test("skipped 条目齐全 → 收", () => {
        expect(write(rec([{fingerprint: "a.ts:1:null", action: "skipped", file: "a.ts",
            file_sha: "ce013625030ba8dba906f756967f9e9ca394464a", confidence: 7}])).exitCode).toBe(0);
    });

    test("skipped 缺 file_sha → 拒", () => {
        // file_sha 是判"文件变没变"的唯一依据(内容指纹)。缺了它这条 skip 永远无法
        // 核实,下一轮只能 fail open 重新报 —— 等于这次跳过白记。
        const r = write(rec([{fingerprint: "a.ts:1:null", action: "skipped", file: "a.ts"}]));
        expect(r.exitCode, "缺 file_sha 照样写进去了").not.toBe(0);
        expect(r.stderr).toContain("file_sha");
    });

    test("skipped 缺 file → 拒，并说清是哪个字段", () => {
        // 这正是 /ship 那份字段清单漏掉 file 时会写出来的形状。
        const r = write(rec([{fingerprint: "a.ts:1:null", action: "skipped"}]));
        expect(r.exitCode, "缺 file 照样写进去了 —— 下一轮会被静默丢掉").not.toBe(0);
        expect(r.stderr).toContain("file");
    });

    test("skipped 缺 fingerprint → 拒", () => {
        expect(write(rec([{action: "skipped", file: "a.ts"}])).exitCode).not.toBe(0);
    });

    test("空串与纯空白等于没写 → 拒", () => {
        for (const bad of ["", "   ", "\t"]) {
            expect(write(rec([{fingerprint: "a.ts:1:x", action: "skipped", file: bad}])).exitCode,
                `file=${JSON.stringify(bad)} 被当成有值`).not.toBe(0);
        }
    });

    test("字段不是字符串 → 拒（null / 数字 / 对象都算没写）", () => {
        for (const bad of [null, 0, 42, {}, []]) {
            expect(write(rec([{fingerprint: "a.ts:1:x", action: "skipped", file: bad}])).exitCode,
                `file=${JSON.stringify(bad)} 被当成有值`).not.toBe(0);
        }
    });

    test("fixed / auto-fixed 缺 file → 放行（去重不读它们）", () => {
        // 拦这些等于无故拒掉整条评审记录,而 /ship 的放行判断要靠它。
        for (const action of ["fixed", "auto-fixed"]) {
            expect(write(rec([{fingerprint: "a.ts:1:x", action}])).exitCode,
                `${action} 被误拦`).toBe(0);
        }
    });

    test("没有 findings 字段 / 空数组 → 放行", () => {
        expect(write(JSON.stringify({type: "review", status: "clean", commit: "abc"})).exitCode).toBe(0);
        expect(write(rec([])).exitCode).toBe(0);
    });

    test("findings 不是数组 → 拒", () => {
        expect(write(rec({fingerprint: "x"})).exitCode).not.toBe(0);
        expect(write(rec("nope")).exitCode).not.toBe(0);
    });

    test("codex-review 的 findings 是计数不是数组 → 放行", () => {
        // 去重那段自己写明要跳过这类记录;它的 findings 是个数字。
        expect(write(JSON.stringify({type: "codex-review", status: "clean", findings: 3})).exitCode).toBe(0);
    });
});
