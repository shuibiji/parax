/**
 * @fileoverview 验证付费评测列表比较和汇总命令
 */

import {describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {formatRuns, loadRuns, parseListArgs} from "../scripts/eval-list.ts";
import {pickPair, resolveEvalPath} from "../scripts/eval-compare.ts";
import {aggregate, formatStats} from "../scripts/eval-summary.ts";
import type {EvalResult, EvalTestEntry} from "./helpers/eval-store.ts";

/**
 * 在临时评测目录中执行测试操作
 * @param action 测试操作
 */
function withDir(action: (dir: string) => void): void {
    const dir = mkdtempSync(join(tmpdir(), "parax-evalcli-"));
    try {
        action(dir);
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
}

/**
 * 创建一条评测用例记录
 * @param name 用例名称
 * @param passed 是否通过
 * @param cost 花费
 * @param turns 轮次
 * @returns 评测用例记录
 */
function entry(name: string, passed: boolean, cost = 1, turns = 10): EvalTestEntry {
    return {
        name,
        suite: "s.ts",
        passed,
        durationMs: turns * 1000,
        costUsd: cost,
        turnsUsed: turns,
        toolCounts: {Read: 2},
    };
}

/**
 * 写入一份带时间戳的评测记录
 * @param dir 评测目录
 * @param file 文件名
 * @param overrides 记录覆盖值
 * @returns 评测文件路径
 */
function writeRun(
    dir: string,
    file: string,
    overrides: Partial<EvalResult> & {tests: EvalTestEntry[]},
): string {
    const passed = overrides.tests.filter((testEntry) => testEntry.passed).length;
    const result: EvalResult = {
        schemaVersion: 1,
        version: "0.1.0",
        branch: "main",
        gitSha: "abc",
        timestamp: "2026-07-28T10:00:00.000Z",
        hostname: "h",
        tier: "gate",
        totalTests: overrides.tests.length,
        passed,
        failed: overrides.tests.length - passed,
        totalCostUsd: overrides.tests.reduce((sum, testEntry) => sum + testEntry.costUsd, 0),
        totalDurationMs: overrides.tests.reduce((sum, testEntry) => sum + testEntry.durationMs, 0),
        ...overrides,
    };
    const path = join(dir, file);
    writeFileSync(path, JSON.stringify(result, null, 2));
    return path;
}

describe("eval:list argument parsing", () => {
    test("parses branch, tier, and limit options", () => {
        expect(parseListArgs(["--branch", "feat/x", "--tier", "periodic", "--limit", "5"]))
            .toEqual({branch: "feat/x", tier: "periodic", limit: 5});
    });

    test("uses unfiltered defaults and a limit of twenty", () => {
        expect(parseListArgs([])).toEqual({branch: null, tier: null, limit: 20});
    });

    test("keeps the default limit for invalid values", () => {
        // 零或非数字限制都会静默生成空表
        expect(parseListArgs(["--limit", "abc"]).limit).toBe(20);
        expect(parseListArgs(["--limit", "-3"]).limit).toBe(20);
        expect(parseListArgs(["--limit"]).limit).toBe(20);
    });
});

describe("eval:list storage", () => {
    test("sorts the newest record first", () => {
        withDir((dir) => {
            writeRun(dir, "a.json", {timestamp: "2026-07-28T09:00:00Z", tests: [entry("x", true)]});
            writeRun(dir, "b.json", {timestamp: "2026-07-28T11:00:00Z", tests: [entry("x", true)]});
            expect(loadRuns(dir).map((run) => run.file)).toEqual(["b.json", "a.json"]);
        });
    });

    test("skips partial and malformed records", () => {
        withDir((dir) => {
            writeRun(dir, "good.json", {tests: [entry("x", true)]});
            writeFileSync(join(dir, "_partial-gate.json"), JSON.stringify({tier: "gate", tests: []}));
            writeFileSync(join(dir, "broken.json"), "{ invalid json");
            expect(loadRuns(dir).map((run) => run.file)).toEqual(["good.json"]);
        });
    });

    test("filters records by branch and tier", () => {
        withDir((dir) => {
            writeRun(dir, "a.json", {branch: "main", tier: "gate", tests: [entry("x", true)]});
            writeRun(dir, "b.json", {branch: "feat", tier: "gate", tests: [entry("x", true)]});
            writeRun(dir, "c.json", {branch: "main", tier: "periodic", tests: [entry("x", true)]});
            expect(loadRuns(dir, {branch: "main"}).map((run) => run.file).sort()).toEqual(["a.json", "c.json"]);
            expect(loadRuns(dir, {tier: "periodic"}).map((run) => run.file)).toEqual(["c.json"]);
        });
    });

    test("returns an empty list for a missing directory", () => {
        expect(loadRuns("/nonexistent-xyz")).toEqual([]);
    });

    test("marks failed runs and gives an empty-state command", () => {
        withDir((dir) => {
            writeRun(dir, "a.json", {tests: [entry("x", true), entry("y", false)]});
            const output = formatRuns(loadRuns(dir), 20);
            expect(
                output.split("\n").some((line) => line.startsWith("!")),
                "Failed run did not receive a marker",
            ).toBe(true);
        });
        expect(formatRuns([], 20)).toContain("PARAX_EVALS=1");
    });

    test("shows unknown usage without erasing measured costs", () => {
        withDir((dir) => {
            writeRun(dir, "unknown.json", {
                timestamp: "2026-07-28T11:00:00Z",
                usageComplete: false,
                tests: [entry("unknown", true, 0, 0)],
            });
            writeRun(dir, "legacy.json", {
                timestamp: "2026-07-28T09:00:00Z",
                tests: [entry("legacy", true, 2, 2)],
            });

            const output = formatRuns(loadRuns(dir), 20);
            expect(output).toContain("unknown");
            expect(output).not.toContain("$0.00");
            expect(output).toContain("$2.00");
            expect(output).toContain("Total cost: usage unknown");
        });
    });
});

describe("eval:compare pair selection", () => {
    test("uses two explicitly named files", () => {
        withDir((dir) => {
            const pair = pickPair(dir, ["a.json", "b.json"]);
            expect(pair).toEqual({before: join(dir, "a.json"), after: join(dir, "b.json")});
        });
    });

    test("finds the previous run for one named file", () => {
        withDir((dir) => {
            writeRun(dir, "old.json", {timestamp: "2026-07-28T09:00:00Z", tests: [entry("x", true)]});
            const newer = writeRun(
                dir,
                "new.json",
                {timestamp: "2026-07-28T11:00:00Z", tests: [entry("x", true)]},
            );
            expect(pickPair(dir, ["new.json"])).toEqual({before: join(dir, "old.json"), after: newer});
        });
    });

    test("does not mix tiers when selecting recent runs", () => {
        // 不同档位运行不同用例集不能混合比较
        withDir((dir) => {
            writeRun(dir, "g1.json", {tier: "gate", timestamp: "2026-07-28T08:00:00Z", tests: [entry("x", true)]});
            writeRun(dir, "g2.json", {tier: "gate", timestamp: "2026-07-28T09:00:00Z", tests: [entry("x", true)]});
            writeRun(dir, "p1.json", {tier: "periodic", timestamp: "2026-07-28T12:00:00Z", tests: [entry("y", true)]});
            expect(pickPair(dir, []), "A lone periodic run was paired anyway").toBeNull();
        });
    });

    test("orders a same-tier pair from older to newer", () => {
        withDir((dir) => {
            writeRun(dir, "g1.json", {tier: "gate", timestamp: "2026-07-28T08:00:00Z", tests: [entry("x", true)]});
            writeRun(dir, "g2.json", {tier: "gate", timestamp: "2026-07-28T09:00:00Z", tests: [entry("x", true)]});
            expect(pickPair(dir, [])).toEqual({before: join(dir, "g1.json"), after: join(dir, "g2.json")});
        });
    });

    test("does not compare a single run with itself", () => {
        withDir((dir) => {
            writeRun(dir, "only.json", {tests: [entry("x", true)]});
            expect(pickPair(dir, [])).toBeNull();
        });
    });

    test("preserves absolute paths and resolves relative names", () => {
        expect(resolveEvalPath("/d", "/abs/x.json")).toBe("/abs/x.json");
        expect(resolveEvalPath("/d", "x.json")).toBe("/d/x.json");
    });
});

describe("eval:summary aggregation", () => {
    test("aggregates pass rate and averages by test name", () => {
        withDir((dir) => {
            writeRun(dir, "a.json", {
                timestamp: "2026-07-28T09:00:00Z",
                tests: [entry("alpha", true, 1, 10), entry("beta", false, 2, 20)],
            });
            writeRun(dir, "b.json", {
                timestamp: "2026-07-28T11:00:00Z",
                tests: [entry("alpha", true, 3, 30), entry("beta", true, 2, 20)],
            });
            const stats = aggregate(dir);
            const alpha = stats.find((stat) => stat.name === "alpha")!;
            expect(alpha.runs).toBe(2);
            expect(alpha.passRate).toBe(1);
            expect(alpha.avgCostUsd).toBeCloseTo(2, 5);
            expect(alpha.avgTurns).toBeCloseTo(20, 5);
            const beta = stats.find((stat) => stat.name === "beta")!;
            expect(beta.passRate).toBe(0.5);
        });
    });

    test("excludes unreported usage from averages", () => {
        withDir((dir) => {
            writeRun(dir, "a.json", {
                usageComplete: false,
                tests: [{...entry("alpha", true, 0, 0), usageReported: false}],
            });
            const stats = aggregate(dir);
            expect(stats[0]!.usageSamples).toBe(0);
            expect(formatStats(stats)).toContain("unknown");
            expect(formatStats(stats)).not.toContain("$0.00");
        });
    });

    test("keeps measured cost when turns are missing", () => {
        withDir((dir) => {
            const measured = entry("alpha", true, 2, 0);
            delete measured.turnsUsed;
            writeRun(dir, "a.json", {tests: [measured]});

            const stats = aggregate(dir);
            expect(stats[0]!.usageSamples).toBe(1);
            const output = formatStats(stats);
            expect(output).toMatch(/\$2\.00\s+unknown\s+PASS/);
            expect(output).not.toMatch(/\$2\.00\s+0\s+PASS/);
        });
    });

    test("chooses the latest state by timestamp", () => {
        withDir((dir) => {
            // 文件名顺序与记录时间顺序故意相反
            writeRun(dir, "z-old.json", {timestamp: "2026-07-28T08:00:00Z", tests: [entry("alpha", false)]});
            writeRun(dir, "a-new.json", {timestamp: "2026-07-28T20:00:00Z", tests: [entry("alpha", true)]});
            expect(
                aggregate(dir).find((stat) => stat.name === "alpha")!.lastPassed,
                "Latest state did not follow the record timestamp",
            ).toBe(true);
        });
    });

    test("sorts the lowest pass rate first", () => {
        withDir((dir) => {
            writeRun(dir, "a.json", {
                tests: [entry("always-pass", true), entry("always-fail", false), entry("half", true)],
            });
            writeRun(dir, "b.json", {
                tests: [entry("always-pass", true), entry("always-fail", false), entry("half", false)],
            });
            expect(aggregate(dir).map((stat) => stat.name)).toEqual(["always-fail", "half", "always-pass"]);
        });
    });

    test("filters aggregation by tier", () => {
        withDir((dir) => {
            writeRun(dir, "g.json", {tier: "gate", tests: [entry("alpha", true)]});
            writeRun(dir, "p.json", {tier: "periodic", tests: [entry("beta", true)]});
            expect(aggregate(dir, "periodic").map((stat) => stat.name)).toEqual(["beta"]);
        });
    });

    test("calls out flaky tests separately", () => {
        withDir((dir) => {
            writeRun(dir, "a.json", {tests: [entry("flaky", true), entry("stable", true)]});
            writeRun(dir, "b.json", {tests: [entry("flaky", false), entry("stable", true)]});
            const output = formatStats(aggregate(dir));
            expect(output).toContain("Flaky tests");
            expect(output).toContain("flaky");
            expect(output.split("Flaky tests")[1] ?? "").not.toContain("stable");
        });
    });

    test("gives an empty-state command", () => {
        expect(formatStats([])).toContain("PARAX_EVALS=1");
    });
});
