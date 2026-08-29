/**
 * @fileoverview 验证 Learning CLI 的标准输入和严格参数合同
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {LEARNING_SUBCOMMANDS} from "../bin/parax-learning.ts";

// 仓库根目录与隔离的用户目录
const ROOT = join(import.meta.dir, "..");
let HOME = "";

/**
 * 在隔离目录中运行 Learning CLI 并保留输出
 * @param args 命令参数
 * @param stdin 可选标准输入
 * @returns 子进程状态与输出
 */
function runResult(args: string[], stdin?: string): {status: number; stdout: string; stderr: string} {
    const processResult = Bun.spawnSync(["bun", "bin/parax-learning.ts", ...args], {
        cwd: ROOT,
        env: {...process.env, HOME},
        ...(stdin === undefined ? {} : {stdin: Buffer.from(stdin)}),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: processResult.exitCode,
        stdout: processResult.stdout.toString(),
        stderr: processResult.stderr.toString(),
    };
}

/**
 * 在隔离目录中运行 Learning CLI
 * @param args 命令参数
 * @param stdin 可选标准输入
 * @returns 进程退出码
 */
function run(args: string[], stdin?: string): number {
    return runResult(args, stdin).status;
}

beforeAll(() => {
    HOME = mkdtempSync(join(tmpdir(), "parax-cli-contract-"));
});

afterAll(() => {
    rmSync(HOME, {recursive: true, force: true});
});

describe("log reads object JSON from stdin without positional arguments", () => {
    test("rejects a legacy positional JSON payload", () => {
        expect(run(["log", '{"type":"pitfall","key":"k","insight":"i","confidence":8}']))
            .toBe(1);
    });

    test("rejects legacy slug and JSON positional arguments", () => {
        expect(run(["log", "some-slug", '{"type":"pitfall"}'])).toBe(1);
    });

    test("rejects non-object JSON values", () => {
        for (const invalid of ['"hello"', "[1,2]", "123", "null"]) {
            expect(run(["log"], invalid)).toBe(1);
        }
    });

    test("rejects empty stdin", () => {
        expect(run(["log"], "")).toBe(1);
    });

    test("accepts object JSON from stdin without positional arguments", () => {
        expect(run([
            "log",
        ], '{"type":"pitfall","key":"cli-ok","insight":"contract holds","confidence":8,"source":"observed"}'))
            .toBe(0);
    });
});

describe("search parses flags strictly", () => {
    test("does not consume the next flag as a value", () => {
        expect(run(["search", "--limit", "--unknown"])).toBe(1);
        expect(run(["search", "--query", "--limit", "5"])).toBe(1);
        expect(run(["search", "--limit", "--type", "pitfall"])).toBe(1);
    });

    test("rejects missing flag values", () => {
        expect(run(["search", "--limit"])).toBe(1);
        expect(run(["search", "--type"])).toBe(1);
        expect(run(["search", "--query"])).toBe(1);
    });

    test("requires a positive integer limit", () => {
        for (const invalid of ["abc", "0", "-5", "1.5", "12abc"]) {
            expect(run(["search", "--limit", invalid])).toBe(1);
        }
    });

    test("rejects unknown options", () => {
        expect(run(["search", "--bogus"])).toBe(1);
    });

    test("rejects legacy slug positional arguments", () => {
        expect(run(["search", "some-slug"])).toBe(1);
        expect(run(["search", "some-slug", "--limit", "5"])).toBe(1);
    });

    test("rejects an unsupported type", () => {
        expect(run(["search", "--type", "not-a-type"])).toBe(1);
    });

    test("accepts supported flag combinations", () => {
        expect(run(["search"])).toBe(0);
        expect(run(["search", "--limit", "5"])).toBe(0);
        expect(run(["search", "--type", "pitfall"])).toBe(0);
        expect(run(["search", "--type", "pitfall", "--query", "contract", "--limit", "3"]))
            .toBe(0);
    });
});

describe("stats reads the strict ledger through the production parser", () => {
    test("returns a closed summary and rejects positional arguments", () => {
        expect(LEARNING_SUBCOMMANDS).toContain("stats");
        expect(run(["stats", "legacy-slug"])).toBe(1);
        expect(run([
            "log",
        ], '{"type":"pattern","key":"stats-row","insight":"summary contract","confidence":7,"source":"observed"}'))
            .toBe(0);

        const result = runResult(["stats"]);
        expect(result.status, result.stderr).toBe(0);
        const stats = JSON.parse(result.stdout) as Record<string, unknown>;
        expect(Object.keys(stats)).toEqual([
            "rawCount",
            "visibleCount",
            "averageConfidence",
            "byType",
        ]);
        expect(stats.rawCount).toBeGreaterThanOrEqual(1);
        expect(stats.visibleCount).toBeGreaterThanOrEqual(1);
        expect(Object.keys(stats.byType as Record<string, number>)).toEqual([
            "pattern",
            "pitfall",
            "preference",
            "architecture",
            "tool",
            "operational",
            "investigation",
        ]);
        expect((stats.byType as Record<string, number>).pattern).toBeGreaterThanOrEqual(1);
    });
});

describe("generated Learn machine-subcommand contract", () => {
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
