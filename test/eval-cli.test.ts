/**
 * @fileoverview 验证付费评测列表比较和汇总命令
 */

import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {loadRuns} from "../scripts/eval-list.ts";
import type {EvalResult, EvalTestEntry} from "./helpers/eval-store.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 在临时评测目录中执行测试操作
 * @param action 测试操作
 */
function withDir(action: (dir: string, sandbox: string) => void): void {
    const dir = mkdtempSync(join(tmpdir(), "parax-evalcli-"));
    try {
        mkdirSync(join(dir, "home"));
        mkdirSync(join(dir, "tmp"));
        const evals = join(dir, "state", "projects", "eval-cli-suite", "evals");
        mkdirSync(evals, {recursive: true});
        action(evals, dir);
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
        schemaVersion: 2,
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

/**
 * 在隔离状态目录中运行指定的评测查询脚本
 * @param sandbox 临时沙箱根目录
 * @param script 脚本相对路径
 * @param args 命令行参数
 * @returns 退出码和输出
 */
function runCli(sandbox: string, script: string, args: string[] = []): {code: number; out: string; err: string} {
    const result = Bun.spawnSync(["bun", join(ROOT, script), ...args], {
        cwd: sandbox,
        env: {
            PATH: process.env.PATH ?? "",
            HOME: join(sandbox, "home"),
            TMPDIR: join(sandbox, "tmp"),
            PARAX_STATE_ROOT: join(sandbox, "state"),
            PARAX_PROJECT_SLUG: "eval-cli-suite",
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        code: result.exitCode ?? -1,
        out: result.stdout.toString(),
        err: result.stderr.toString(),
    };
}

test("applies branch, tier and limit filters without swallowing subsequent flags", () => {
    withDir((dir, sandbox) => {
        for (let index = 0; index < 24; index++) {
            writeRun(dir, `${index}.json`, {
                branch: index < 8 ? "main" : "feat/x",
                tier: index < 16 ? "periodic" : "gate",
                tests: [entry("x", true)],
            });
        }
        for (const args of [[], ["--limit"], ...["0", "1x", "abc", "-3"].map((n) => ["--limit", n])]) {
            expect(runCli(sandbox, "scripts/eval-list.ts", args).out).toContain("24 total, showing latest 20");
        }
        const filtered = runCli(sandbox, "scripts/eval-list.ts", ["--branch", "feat/x", "--tier", "periodic", "--limit", "5"]);
        expect(filtered.out).toContain("8 total, showing latest 5");
        expect(filtered.out.match(/feat\/x +periodic/g)).toHaveLength(5);
        expect(runCli(sandbox, "scripts/eval-list.ts", ["--branch", "--tier", "periodic"]).out).toContain("16 total, showing latest 16");
        expect(runCli(sandbox, "scripts/eval-list.ts", ["--tier", "--limit", "5"]).out).toContain("24 total, showing latest 5");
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
        withDir((dir) => expect(loadRuns(join(dir, "missing"))).toEqual([]));
    });

    test("shows unknown usage without erasing measured costs", () => {
        withDir((dir, sandbox) => {
            writeRun(dir, "unknown.json", {
                timestamp: "2026-07-28T11:00:00Z",
                usageComplete: false,
                tests: [entry("unknown", true, 0, 0)],
            });
            writeRun(dir, "legacy.json", {
                timestamp: "2026-07-28T09:00:00Z",
                tests: [entry("legacy", true, 2, 2)],
            });

            const output = runCli(sandbox, "scripts/eval-list.ts").out;
            expect(output).toMatch(/11:00 +main +gate +1\/1 +unknown/);
            expect(output).not.toContain("$0.00");
            expect(output).toMatch(/09:00 +main +gate +1\/1 +\$2\.00/);
            expect(output).toContain("Total cost: usage unknown");
        });
    });
});

describe("eval:compare pair selection", () => {
    test("finds only an older previous run for one named file and reports no match for the earliest run", () => {
        withDir((dir, sandbox) => {
            writeRun(dir, "oldest.json", {timestamp: "2026-07-28T08:00:00Z", tests: [entry("x", true)]});
            writeRun(dir, "middle.json", {timestamp: "2026-07-28T10:00:00Z", tests: [entry("x", false)]});
            writeRun(dir, "newest.json", {timestamp: "2026-07-28T12:00:00Z", tests: [entry("x", true)]});
            const result = runCli(sandbox, "scripts/eval-compare.ts", ["middle.json"]);
            expect(result.out).toContain("main @ 2026-07-28 08:00");
            expect(result.out).toMatch(/x +pass → fail/);
            expect(runCli(sandbox, "scripts/eval-compare.ts", ["oldest.json"]).out).toContain("No comparable eval runs found.");
        });
    });

    test("skips equal timestamps unless both files are explicitly named", () => {
        withDir((dir, sandbox) => {
            writeRun(dir, "pass.json", {tests: [entry("x", true)]});
            writeRun(dir, "fail.json", {tests: [entry("x", false)]});
            expect(runCli(sandbox, "scripts/eval-compare.ts", ["fail.json"]).out).toContain("No comparable eval runs found.");
            expect(runCli(sandbox, "scripts/eval-compare.ts", []).out).toContain("No comparable eval runs found.");
            expect(runCli(sandbox, "scripts/eval-compare.ts", ["pass.json", "fail.json"]).out).toMatch(/x +pass → fail/);
        });
    });

    test("does not mix tiers when selecting recent runs", () => {
        // 不同档位运行不同用例集，跨档位差额无比较意义
        withDir((dir, sandbox) => {
            writeRun(dir, "g1.json", {tier: "gate", timestamp: "2026-07-28T08:00:00Z", tests: [entry("x", true)]});
            writeRun(dir, "g2.json", {tier: "gate", timestamp: "2026-07-28T09:00:00Z", tests: [entry("x", true)]});
            writeRun(dir, "p1.json", {tier: "periodic", timestamp: "2026-07-28T12:00:00Z", tests: [entry("y", true)]});
            expect(runCli(sandbox, "scripts/eval-compare.ts", []).out).toContain("No comparable eval runs found.");
        });
    });

    test("orders a same-tier pair from older to newer and prefers the same branch", () => {
        withDir((dir, sandbox) => {
            writeRun(dir, "g-main-old.json", {branch: "main", tier: "gate", timestamp: "2026-07-28T08:00:00Z", tests: [entry("x", true)]});
            writeRun(dir, "g-other.json", {branch: "feat/other", tier: "gate", timestamp: "2026-07-28T09:00:00Z", tests: [entry("x", true)]});
            writeRun(dir, "g-main-new.json", {branch: "main", tier: "gate", timestamp: "2026-07-28T10:00:00Z", tests: [entry("x", false)]});
            const output = runCli(sandbox, "scripts/eval-compare.ts").out;
            expect(output).toContain("main @ 2026-07-28 08:00");
            expect(output).toContain("pass → fail");
        });
    });

    test("does not compare a single run with itself", () => {
        withDir((dir, sandbox) => {
            writeRun(dir, "only.json", {tests: [entry("x", true)]});
            expect(runCli(sandbox, "scripts/eval-compare.ts", []).out).toContain("No comparable eval runs found.");
        });
    });
});

describe("eval:summary aggregation", () => {
    test("aggregates pass rate and averages by test name", () => {
        // 将五位小数放大到整数列，避免终端舍入掩盖均值误差
        const scale = 1_000_000;
        withDir((dir, sandbox) => {
            writeRun(dir, "a.json", {
                timestamp: "2026-07-28T09:00:00Z",
                tests: [entry("alpha", true, scale, 10 * scale), entry("beta", false, 2, 20)],
            });
            writeRun(dir, "b.json", {
                timestamp: "2026-07-28T11:00:00Z",
                tests: [entry("alpha", true, 3 * scale, 30 * scale), entry("beta", true, 2, 20)],
            });
            const output = runCli(sandbox, "scripts/eval-summary.ts").out;
            const alpha = output.match(/alpha +(100%) +(\d+) +\$(\S+) +(\d+)/)!;
            expect(Number(alpha[2])).toBe(2);
            expect(Number(alpha[3]) / scale).toBeCloseTo(2, 5);
            expect(Number(alpha[4]) / scale).toBeCloseTo(20, 5);
            expect(output).toMatch(/beta +50% +2 /);
        });
    });

    test("excludes unreported usage from averages", () => {
        withDir((dir, sandbox) => {
            writeRun(dir, "a.json", {
                usageComplete: false,
                tests: [{...entry("alpha", true, 0, 0), usageReported: false}],
            });
            const output = runCli(sandbox, "scripts/eval-summary.ts").out;
            expect(output).toMatch(/alpha +100% +1 +unknown +unknown +PASS/);
            expect(output).not.toContain("$0.00");
        });
    });

    test("keeps measured cost when turns are missing", () => {
        withDir((dir, sandbox) => {
            const measured = entry("alpha", true, 2, 0);
            delete measured.turnsUsed;
            writeRun(dir, "a.json", {tests: [measured]});

            const output = runCli(sandbox, "scripts/eval-summary.ts").out;
            expect(output).toContain("Per-test summary (1 total, lowest pass rate first)");
            expect(output).toMatch(/\$2\.00\s+unknown\s+PASS/);
            expect(output).not.toMatch(/\$2\.00\s+0\s+PASS/);
        });
    });

    test("chooses the latest state by timestamp", () => {
        withDir((dir, sandbox) => {
            // 文件名顺序与记录时间顺序故意相反
            writeRun(dir, "z-old.json", {timestamp: "2026-07-28T08:00:00Z", tests: [entry("alpha", false)]});
            writeRun(dir, "a-new.json", {timestamp: "2026-07-28T20:00:00Z", tests: [entry("alpha", true)]});
            expect(runCli(sandbox, "scripts/eval-summary.ts").out).toMatch(/alpha +50% +2 +.*PASS/);
        });
    });

    test("sorts the lowest pass rate first and highest average cost within ties", () => {
        withDir((dir, sandbox) => {
            writeRun(dir, "a.json", {
                tests: [entry("cheap-fail", false, 1), entry("expensive-fail", false, 4), entry("half", true), entry("always-pass", true)],
            });
            writeRun(dir, "b.json", {
                tests: [entry("cheap-fail", false, 1), entry("expensive-fail", false, 4), entry("half", false), entry("always-pass", true)],
            });
            expect(runCli(sandbox, "scripts/eval-summary.ts").out.match(/^[ ]*(\S+)(?= +\d+%)/gm)?.map((name) => name.trim())).toEqual(["expensive-fail", "cheap-fail", "half", "always-pass"]);
        });
    });

    test("filters aggregation by tier", () => {
        withDir((dir, sandbox) => {
            writeRun(dir, "g.json", {tier: "gate", tests: [entry("alpha", true)]});
            writeRun(dir, "p.json", {tier: "periodic", tests: [entry("beta", true)]});
            const output = runCli(sandbox, "scripts/eval-summary.ts", ["--tier", "periodic"]).out;
            expect(output).toContain("beta");
            expect(output).not.toContain("alpha");
        });
    });

    test("calls out flaky tests separately", () => {
        withDir((dir, sandbox) => {
            writeRun(dir, "a.json", {tests: [entry("flaky", true), entry("stable", true)]});
            writeRun(dir, "b.json", {tests: [entry("flaky", false), entry("stable", true)]});
            const output = runCli(sandbox, "scripts/eval-summary.ts").out;
            expect(output).toContain("Flaky tests (1): flaky");
            expect(output.split("Flaky tests")[1] ?? "").not.toContain("stable");
        });
    });
});

describe("eval CLI entrypoints", () => {
    test("handles empty history, unmatched filters, and truncated list totals", () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-eval-cli-exec-"));
        try {
            mkdirSync(join(sandbox, "home"), {recursive: true});
            mkdirSync(join(sandbox, "tmp"), {recursive: true});
            const evals = join(sandbox, "state", "projects", "eval-cli-suite", "evals");

            const emptyList = runCli(sandbox, "scripts/eval-list.ts");
            expect(emptyList.code).toBe(0);
            expect(emptyList.out).toContain("No paid eval runs yet. Start with: PARAX_EVALS=1 bun run test:gate");

            const emptySummary = runCli(sandbox, "scripts/eval-summary.ts");
            expect(emptySummary.code).toBe(0);
            expect(emptySummary.out).toContain("No paid eval runs yet. Start with: PARAX_EVALS=1 bun run test:gate");

            mkdirSync(evals, {recursive: true});
            writeRun(evals, "run1.json", {
                timestamp: "2026-07-28T09:00:00Z",
                tier: "gate",
                tests: [entry("flaky-case", true, 2, 8), entry("solid-case", true, 1, 5)],
            });
            writeRun(evals, "run2.json", {
                timestamp: "2026-07-28T11:00:00Z",
                tier: "gate",
                tests: [entry("flaky-case", false, 4, 12), entry("solid-case", true, 1, 5)],
            });
            writeFileSync(join(evals, "_partial-gate.json"), JSON.stringify({tier: "gate", tests: [entry("ignored", false, 99, 99)]}));

            const unmatchedList = runCli(sandbox, "scripts/eval-list.ts", ["--tier", "codex"]);
            expect(unmatchedList.code).toBe(0);
            expect(unmatchedList.out.trim()).toBe("No matching paid eval runs.");

            const unmatchedSummary = runCli(sandbox, "scripts/eval-summary.ts", ["--tier", "codex"]);
            expect(unmatchedSummary.code).toBe(0);
            expect(unmatchedSummary.out.trim()).toBe("No matching paid eval runs.");

            const limitedList = runCli(sandbox, "scripts/eval-list.ts", ["--limit", "1"]);
            expect(limitedList.code).toBe(0);
            expect(limitedList.out).toContain("Paid eval runs (2 total, showing latest 1)");
            expect(limitedList.out).toContain("! 2026-07-28 11:00");
            expect(limitedList.out).not.toContain("2026-07-28 09:00");
            expect(limitedList.out).toContain("Total cost: $8.00");

            const summary = runCli(sandbox, "scripts/eval-summary.ts");
            expect(summary.code).toBe(0);
            expect(summary.out).toContain("Flaky tests (1): flaky-case");
            expect(summary.out).not.toContain("ignored");
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });

    test("enforces eval:compare exit codes for missing files, earliest runs, tier mismatches, and valid pairs", () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-eval-compare-exec-"));
        try {
            mkdirSync(join(sandbox, "home"), {recursive: true});
            mkdirSync(join(sandbox, "tmp"), {recursive: true});
            const evals = join(sandbox, "state", "projects", "eval-cli-suite", "evals");
            mkdirSync(evals, {recursive: true});

            const oneMissing = runCli(sandbox, "scripts/eval-compare.ts", ["missing.json"]);
            expect(oneMissing.code).toBe(1);
            expect(oneMissing.err).toContain("File not found:");

            writeRun(evals, "gate-old.json", {
                branch: "topic",
                timestamp: "2026-07-28T09:00:00Z",
                tier: "gate",
                tests: [entry("case-a", true, 1, 5)],
            });
            writeRun(evals, "gate-new.json", {
                timestamp: "2026-07-28T11:00:00Z",
                tier: "gate",
                tests: [entry("case-a", false, 2, 10)],
            });
            writeRun(evals, "periodic.json", {
                timestamp: "2026-07-28T12:00:00Z",
                tier: "periodic",
                tests: [entry("case-b", true, 3, 8)],
            });

            const missingSecond = runCli(sandbox, "scripts/eval-compare.ts", ["gate-old.json", "missing.json"]);
            expect(missingSecond.code).toBe(1);
            expect(missingSecond.err.trim()).toBe(`File not found: ${join(evals, "missing.json")}`);

            const earliest = runCli(sandbox, "scripts/eval-compare.ts", ["gate-old.json"]);
            expect(earliest.code).toBe(0);
            expect(earliest.out).toContain("No comparable eval runs found.");

            const mismatch = runCli(sandbox, "scripts/eval-compare.ts", [join(evals, "gate-old.json"), "periodic.json"]);
            expect(mismatch.code).toBe(1);
            expect(mismatch.err).toContain("Cannot compare different tiers: gate vs periodic.");

            const compared = runCli(sandbox, "scripts/eval-compare.ts", ["gate-new.json"]);
            expect(compared.code).toBe(0);
            expect(compared.out).toContain("Compared with previous run: topic @ 2026-07-28 09:00");
            expect(compared.out).toMatch(/case-a +pass → fail  ↓/);
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });
});
