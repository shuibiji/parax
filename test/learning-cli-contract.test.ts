/**
 * @fileoverview parax-learning.ts 的 CLI 契约(自算 slug、零位置参数)。
 * 钉死错误路径:log 拒位置参数/非对象 JSON;search 的旗标解析(取值不吞下一个旗标、
 * --limit 严格正整数、未知选项、残留位置参数)。这些是自算改造引入的新契约,
 * 之前只有手工验证、没有回归保护。HOME 沙箱化,不碰真实账本。
 */
import {describe, test, expect, beforeAll, afterAll} from "bun:test";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {LEARNING_SUBCOMMANDS} from "../bin/parax-learning.ts";

const ROOT = join(import.meta.dir, "..");
let HOME = "";

function run(args: string[], stdin?: string): number {
    const p = Bun.spawnSync(["bun", "bin/parax-learning.ts", ...args], {
        cwd: ROOT,
        env: {...process.env, HOME},
        ...(stdin === undefined ? {} : {stdin: Buffer.from(stdin)}),
        stdout: "ignore",
        stderr: "ignore",
    });
    return p.exitCode;
}

beforeAll(() => {
    HOME = mkdtempSync(join(tmpdir(), "parax-cli-contract-"));
});
afterAll(() => {
    rmSync(HOME, {recursive: true, force: true});
});

describe("log:零位置参数 + JSON 走 stdin", () => {
    test("旧写法 log '<json>'(JSON 作位置参数)被拒", () => {
        expect(run(["log", '{"type":"pitfall","key":"k","insight":"i","confidence":8}'])).toBe(1);
    });

    test("旧写法 log <slug> '<json>'(两个位置参数)被拒", () => {
        expect(run(["log", "some-slug", '{"type":"pitfall"}'])).toBe(1);
    });

    test("非对象 JSON(字符串/数组/数字/null)被拒", () => {
        for (const bad of ['"hello"', "[1,2]", "123", "null"]) {
            expect(run(["log"], bad)).toBe(1);
        }
    });

    test("stdin 空被拒", () => {
        expect(run(["log"], "")).toBe(1);
    });

    test("合法:JSON 走 stdin、无位置参数", () => {
        expect(run(["log"], '{"type":"pitfall","key":"cli-ok","insight":"contract holds","confidence":8,"source":"observed"}')).toBe(0);
    });
});

describe("search:旗标解析严格化", () => {
    test("取值不得吞掉下一个旗标", () => {
        expect(run(["search", "--limit", "--unknown"])).toBe(1);
        expect(run(["search", "--query", "--limit", "5"])).toBe(1);
        expect(run(["search", "--limit", "--type", "pitfall"])).toBe(1);
    });

    test("旗标缺值被拒", () => {
        expect(run(["search", "--limit"])).toBe(1);
        expect(run(["search", "--type"])).toBe(1);
        expect(run(["search", "--query"])).toBe(1);
    });

    test("--limit 必须是正整数(非法值不得静默回落默认)", () => {
        for (const bad of ["abc", "0", "-5", "1.5", "12abc"]) {
            expect(run(["search", "--limit", bad])).toBe(1);
        }
    });

    test("未知选项被拒", () => {
        expect(run(["search", "--bogus"])).toBe(1);
    });

    test("残留位置参数(旧写法传 slug)被拒", () => {
        expect(run(["search", "some-slug"])).toBe(1);
        expect(run(["search", "some-slug", "--limit", "5"])).toBe(1);
    });

    test("--type 非法值被拒", () => {
        expect(run(["search", "--type", "not-a-type"])).toBe(1);
    });

    test("合法组合通过", () => {
        expect(run(["search"])).toBe(0);
        expect(run(["search", "--limit", "5"])).toBe(0);
        expect(run(["search", "--type", "pitfall"])).toBe(0);
        expect(run(["search", "--type", "pitfall", "--query", "contract", "--limit", "3"])).toBe(0);
    });
});

describe("generated /learn machine-subcommand contract", () => {
    test("documents the complete production subcommand set", () => {
        const skill = readFileSync(join(ROOT, "skills", "learn", "SKILL.md"), "utf8");
        const start = skill.indexOf("## Operations");
        const end = skill.indexOf("\n## Prune", start);
        expect(start).toBeGreaterThan(-1);
        expect(end).toBeGreaterThan(start);
        const operations = skill.slice(start, end);
        const documented = [...operations.matchAll(/^\| `([^`]+)` \|/gm)]
            .map((match) => match[1]!)
            .sort();
        expect(documented).toEqual([...LEARNING_SUBCOMMANDS].sort());
        expect(operations).toContain(
            `provides ${LEARNING_SUBCOMMANDS.length} machine subcommands:`,
        );
    });
});
