/**
 * @fileoverview 验证评测结果的收集、比较和落盘合同
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {basename, join} from "node:path";
import {createEvalCollector, recordEval, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {
    commentary,
    compareRuns,
    countTools,
    EvalCollector,
    EVAL_SCHEMA_VERSION,
    evalDir,
    findPreviousRun,
    formatComparison,
    formatSummary,
    type EvalResult,
    type EvalTestEntry,
} from "./helpers/eval-store.ts";

const envKeys = ["GIT_AUTHOR_DATE", "PARAX_STATE_ROOT", "PARAX_EVALS", "PARAX_EVALS_ALL", "PARAX_EVALS_TIER", "PARAX_EVALS_CODEX"];
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
    for (const key of envKeys) {
        savedEnv[key] = process.env[key];
    }
});

afterEach(() => {
    for (const key of envKeys) {
        if (savedEnv[key] === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = savedEnv[key];
        }
    }
});

/**
 * 构造一条评测用例结果
 * @param overrides 字段覆盖值
 * @returns 评测用例结果
 */
function entry(overrides: Partial<EvalTestEntry> & {name: string}): EvalTestEntry {
    return {
        suite: "test/x.test.ts",
        passed: true,
        durationMs: 10_000,
        costUsd: 1.0,
        turnsUsed: 10,
        toolCounts: {Read: 5, Bash: 5},
        ...overrides,
    };
}

/**
 * 构造一次完整评测结果
 * @param overrides 字段覆盖值
 * @returns 完整评测结果
 */
function run(overrides: Partial<EvalResult> & {tests: EvalTestEntry[]}): EvalResult {
    const passed = overrides.tests.filter((testEntry) => testEntry.passed).length;
    return {
        schemaVersion: EVAL_SCHEMA_VERSION,
        version: "0.1.0",
        branch: "main",
        gitSha: "abc1234",
        timestamp: "2026-07-28T10:00:00.000Z",
        hostname: "h",
        tier: "gate",
        totalTests: overrides.tests.length,
        passed,
        failed: overrides.tests.length - passed,
        totalCostUsd: overrides.tests.reduce((sum, testEntry) => sum + testEntry.costUsd, 0),
        totalDurationMs: overrides.tests.reduce(
            (sum, testEntry) => sum + testEntry.durationMs,
            0,
        ),
        ...overrides,
    };
}

describe("evaluation result directory", () => {
    test("returns an absolute path accepted by file APIs", () => {
        delete process.env.PARAX_STATE_ROOT;
        expect(evalDir()).toStartWith(join(homedir(), ".parax", "projects"));
        expect(evalDir()).not.toStartWith("~");
    });
});

test("fixture setup reports a failed initial commit before returning", () => {
    const root = mkdtempSync(join(tmpdir(), "parax-fixture-git-"));
    try {
        process.env.GIT_AUTHOR_DATE = "invalid-date";
        expect(() => setupSkillFixture({
            repoRoot: join(import.meta.dir, ".."), skillName: "tdd", tmpPrefix: join(basename(root), "repo-"),
        })).toThrow(/git commit/);
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("tool-call counts", () => {
    test("aggregates calls by tool name", () => {
        expect(countTools([{tool: "Read"}, {tool: "Bash"}, {tool: "Read"}]))
            .toEqual({Read: 2, Bash: 1});
    });

    test("returns an empty object for an empty list", () => {
        expect(countTools([])).toEqual({});
    });
});

describe("run comparison", () => {
    test("classifies fixed and newly failing tests", () => {
        const before = run({
            tests: [
                entry({name: "a", passed: false}),
                entry({name: "b", passed: true}),
            ],
        });
        const after = run({
            tests: [
                entry({name: "a", passed: true}),
                entry({name: "b", passed: false}),
            ],
        });
        const comparison = compareRuns(before, after, "b.json", "a.json");
        expect(comparison.improved).toBe(1);
        expect(comparison.regressed).toBe(1);
        expect(comparison.deltas.find((delta) => delta.name === "a")?.change).toBe("improved");
        expect(comparison.deltas.find((delta) => delta.name === "b")?.change).toBe("regressed");
    });

    test("marks tests missing from the new run", () => {
        const before = run({tests: [entry({name: "old-name"})]});
        const after = run({tests: [entry({name: "new-name"})]});
        const comparison = compareRuns(before, after, "b", "a");
        expect(comparison.deltas.map((delta) => delta.name).sort())
            .toEqual(["new-name", "old-name (removed)"]);
    });

    test("matches names only within the same suite and reports absent tests as not run", () => {
        const before = run({tests: [entry({suite: "plan", name: "same", passed: false}), entry({suite: "qa", name: "same"})]});
        const after = run({tests: [entry({suite: "plan", name: "same"}), entry({suite: "ship", name: "same"})]});
        const comparison = compareRuns(before, after, "before", "after");
        expect(comparison.improved).toBe(1);
        expect(comparison.deltas).toHaveLength(3);
        const text = formatComparison(comparison);
        expect(text).toContain("not run → pass");
        expect(text).toContain("pass → not run");
        expect(text).not.toMatch(/removed|still fail/);
        expect(comparison.costDelta).toBeNull();
    });

    test("does not count a new failing test as a regression without a baseline", () => {
        const comparison = compareRuns(
            run({tests: []}),
            run({tests: [entry({name: "new", passed: false})]}),
            "b",
            "a",
        );
        expect(comparison.regressed).toBe(0);
        expect(comparison.unchanged).toBe(1);
    });

    test("calculates aggregate and per-tool call changes", () => {
        const before = run({
            tests: [entry({name: "a", toolCounts: {Read: 3, Bash: 2}})],
        });
        const after = run({
            tests: [entry({name: "a", toolCounts: {Read: 3, Bash: 9, Write: 1}})],
        });
        const comparison = compareRuns(before, after, "b", "a");
        expect(comparison.toolsBefore).toBe(5);
        expect(comparison.toolsAfter).toBe(13);
        expect(comparison.toolBreakdown).toEqual({Bash: [2, 9], Write: [0, 1]});
    });

    test("calculates cost and duration changes", () => {
        const before = run({
            tests: [entry({name: "a", costUsd: 1.0, durationMs: 10_000})],
        });
        const after = run({
            tests: [entry({name: "a", costUsd: 2.5, durationMs: 4_000})],
        });
        const comparison = compareRuns(before, after, "b", "a");
        expect(comparison.costDelta).toBeCloseTo(1.5, 5);
        expect(comparison.durationDelta).toBe(-6_000);
    });
});

describe("missing usage data", () => {
    test("reports unknown usage without calculating a cost change", () => {
        const known = run({tests: [entry({name: "a", costUsd: 1, turnsUsed: 4})]});
        const unknown = run({
            tests: [entry({
                name: "a",
                costUsd: 0,
                turnsUsed: 0,
                usageReported: false,
            })],
            usageComplete: false,
        });

        const comparison = compareRuns(known, unknown, "before.json", "after.json");
        expect(comparison.costDelta).toBeNull();
        expect(formatComparison(comparison)).toContain("Usage unknown");
        const summary = formatSummary(unknown, "result.json");
        expect(summary).toContain("Usage unknown");
        expect(summary).not.toContain("$0.00");
    });
});

describe("comparison commentary", () => {
    test("places regressions before other commentary", () => {
        const before = run({
            tests: [
                entry({name: "regressed", passed: true}),
                entry({name: "fixed", passed: false}),
            ],
        });
        const after = run({
            tests: [
                entry({name: "regressed", passed: false}),
                entry({name: "fixed", passed: true}),
            ],
        });
        const notes = commentary(compareRuns(before, after, "b", "a"));
        expect(notes[0], `first note is not the regression: ${notes[0]}`)
            .toContain("Regression");
        expect(notes.some((note) => note.includes("Fixed"))).toBe(true);
    });

    test("reports large turn growth without reporting small fluctuations", () => {
        const large = compareRuns(
            run({tests: [entry({name: "a", turnsUsed: 10})]}),
            run({tests: [entry({name: "a", turnsUsed: 20})]}),
            "b",
            "a",
        );
        expect(commentary(large).some((note) => note.includes("10 more turns"))).toBe(true);

        const small = compareRuns(
            run({tests: [entry({name: "a", turnsUsed: 10})]}),
            run({tests: [entry({name: "a", turnsUsed: 11})]}),
            "b",
            "a",
        );
        expect(commentary(small).some((note) => note.includes("turn"))).toBe(false);
    });

    test("requires both relative and absolute cost growth", () => {
        const loud = compareRuns(
            run({tests: [entry({name: "a", costUsd: 1.0})]}),
            run({tests: [entry({name: "a", costUsd: 2.0})]}),
            "b",
            "a",
        );
        expect(commentary(loud).some((note) => note.includes("more expensive"))).toBe(true);

        const quiet = compareRuns(
            run({tests: [entry({name: "a", costUsd: 0.01})]}),
            run({tests: [entry({name: "a", costUsd: 0.02})]}),
            "b",
            "a",
        );
        expect(commentary(quiet).some((note) => note.includes("more expensive"))).toBe(false);
    });

    test("does not claim no regressions while tests still fail", () => {
        const failing = [
            entry({name: "a", passed: false}),
            entry({name: "b", passed: false}),
            entry({name: "c", passed: false}),
        ];
        const notes = commentary(compareRuns(
            run({tests: failing}),
            run({tests: failing}),
            "b",
            "a",
        ));
        expect(notes.some((note) => note.includes("3 tests still fail"))).toBe(true);
        expect(notes.some((note) => note.includes("no regressions"))).toBe(false);
    });

    test("reports stability when at least three tests remain unchanged", () => {
        const same = [entry({name: "a"}), entry({name: "b"}), entry({name: "c"})];
        const notes = commentary(compareRuns(
            run({tests: same}),
            run({tests: same}),
            "b",
            "a",
        ));
        expect(notes.some((note) => note.includes("Stable run"))).toBe(true);
    });
});

describe("previous evaluation lookup", () => {
    const tests = [entry({name: "same"})];

    /**
     * 在临时评测目录中运行回调
     * @param callback 临时目录回调
     */
    const withDir = (callback: (dir: string) => void): void => {
        const dir = mkdtempSync(join(tmpdir(), "parax-evaldir-"));
        try {
            callback(dir);
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    };

    /**
     * 写入一份评测结果夹具
     * @param dir 评测目录
     * @param name 文件名
     * @param data 结果字段
     */
    const put = (dir: string, name: string, data: Partial<EvalResult>): void =>
        writeFileSync(join(dir, name), JSON.stringify({
            tier: "gate",
            branch: "main",
            timestamp: "",
            tests,
            ...data,
        }));

    test("skips a newer result from an unrelated suite", () => {
        withDir((dir) => {
            put(dir, "match.json", {timestamp: "2026-07-28T09:00:00Z", tests: [entry({name: "prior"})]});
            put(dir, "other.json", {timestamp: "2026-07-28T12:00:00Z", tests: [entry({name: "same", suite: "other"})]});
            expect(findPreviousRun(dir, "gate", "main", "", tests)).toBe(join(dir, "match.json"));
        });
    });

    test("prefers the same branch before falling back to the newest branch", () => {
        withDir((dir) => {
            put(dir, "a.json", {branch: "other", timestamp: "2026-07-28T12:00:00Z"});
            put(dir, "b.json", {branch: "main", timestamp: "2026-07-28T09:00:00Z"});
            expect(findPreviousRun(dir, "gate", "main", "", tests)).toBe(join(dir, "b.json"));
            expect(findPreviousRun(dir, "gate", "nobody", "", tests)).toBe(join(dir, "a.json"));
        });
    });

    test("filters other tiers, partial files, and the current file", () => {
        withDir((dir) => {
            put(dir, "gate.json", {tier: "gate", timestamp: "2026-07-28T10:00:00Z"});
            put(dir, "periodic.json", {
                tier: "periodic",
                timestamp: "2026-07-28T11:00:00Z",
            });
            put(dir, "_partial-gate.json", {
                tier: "gate",
                timestamp: "2026-07-28T12:00:00Z",
            });
            expect(findPreviousRun(dir, "gate", "main", "", tests), "lookup selected an invalid file")
                .toBe(join(dir, "gate.json"));
            expect(
                findPreviousRun(dir, "gate", "main", join(dir, "gate.json"), tests),
                "lookup did not exclude the current file",
            ).toBeNull();
        });
    });

    test("returns null for a missing directory or malformed files", () => {
        expect(findPreviousRun("/nonexistent-dir-xyz", "gate", "main", "", tests)).toBeNull();
        withDir((dir) => {
            writeFileSync(join(dir, "bad.json"), "{ 这不是 json");
            expect(findPreviousRun(dir, "gate", "main", "", tests)).toBeNull();
        });
    });
});

describe("usage state collection", () => {
    test("preserves missing CLI usage reports", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-eval-usage-"));
        try {
            const collector = new EvalCollector("gate", join(dir, "evals"));
            recordEval(collector, {
                name: "early-stop",
                suite: "pipeline-handoffs",
                passed: true,
                result: {
                    costUsd: 0,
                    duration: 1000,
                    turnsUsed: 0,
                    usageReported: false,
                    exitReason: "stopped_early",
                    model: "fixture-response-model",
                    toolCalls: [],
                },
            });
            const saved = JSON.parse(readFileSync(collector.finalize()!, "utf8")) as EvalResult;
            expect(saved.tests[0]!.usageReported).toBe(false);
            expect(saved.usageComplete).toBe(false);
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });
});

describe("collector persistence", () => {
    /**
     * 在隔离的评测目录中运行回调
     * @param callback 临时目录回调
     */
    const withHome = (callback: (dir: string) => void): void => {
        const dir = mkdtempSync(join(tmpdir(), "parax-evalcol-"));
        try {
            callback(join(dir, "evals"));
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    };

    test.each([
        {tier: "gate", selected: "gate", all: "0", codex: "0"},
        {tier: "periodic", selected: "periodic", all: "0", codex: "0"},
        {tier: "periodic", selected: "", all: "1", codex: "0"},
        {tier: "periodic", selected: "gate", all: "1", codex: "1"},
        {tier: "gate", selected: "periodic", all: "1", codex: "1"},
        {tier: "codex", selected: "periodic", all: "0", codex: "1"},
    ] as const)("records the active suite tier: %j", ({tier, selected, all, codex}) => {
        withHome((dir) => {
            process.env.PARAX_STATE_ROOT = dir;
            process.env.PARAX_EVALS = "1";
            process.env.PARAX_EVALS_ALL = all;
            process.env.PARAX_EVALS_TIER = selected;
            process.env.PARAX_EVALS_CODEX = codex;
            const collector = tier === "periodic" ? createEvalCollector() : createEvalCollector(tier);
            collector!.add(entry({name: "fixture"}));
            const saved = JSON.parse(readFileSync(collector!.finalize()!, "utf8")) as EvalResult;
            expect(saved.tier).toBe(tier);
        });
    });

    test("persists a partial result after every added test", () => {
        withHome((dir) => {
            const collector = new EvalCollector("gate", dir);
            collector.add(entry({name: "first"}));
            const partialPath = join(dir, "_partial-gate.json");
            expect(existsSync(partialPath), "partial file was not written after the first test")
                .toBe(true);
            const first = JSON.parse(readFileSync(partialPath, "utf8")) as EvalResult;
            expect(first.partial, "partial file does not identify itself").toBe(true);
            expect(first.tests).toHaveLength(1);

            collector.add(entry({name: "second"}));
            const second = JSON.parse(readFileSync(partialPath, "utf8")) as EvalResult;
            expect(second.tests).toHaveLength(2);
        });
    });

    test("leaves no temporary file after an atomic partial write", () => {
        withHome((dir) => {
            const collector = new EvalCollector("gate", dir);
            for (let index = 0; index < 5; index++) {
                collector.add(entry({name: `test-${index}`}));
            }
            const remaining = readdirSync(dir);
            expect(
                remaining.filter((file) => file.endsWith(".tmp")),
                "temporary files remain after partial writes",
            ).toEqual([]);
            const raw = readFileSync(join(dir, "_partial-gate.json"), "utf8");
            expect(() => JSON.parse(raw), "partial file is not valid JSON").not.toThrow();
            expect((JSON.parse(raw) as EvalResult).tests).toHaveLength(5);
        });
    });

    test("writes partial results through a temporary file and rename", () => {
        const source = readFileSync(join(import.meta.dir, "helpers", "eval-store.ts"), "utf8");
        const body = source.slice(
            source.indexOf("private savePartial()"),
            source.indexOf("private snapshot("),
        );
        expect(body.length, "savePartial body is missing").toBeGreaterThan(0);
        expect(body, "partial writes no longer use a temporary file")
            .toContain("const tmp = `${path}.tmp`");
        expect(body, "partial writes no longer rename the temporary file")
            .toContain("renameSync(tmp, path)");
        expect(body.includes("writeFileSync(path"), "partial writes target the final path directly")
            .toBe(false);
    });

    test("finalizes to a versioned branch and tier file", () => {
        withHome((dir) => {
            const collector = new EvalCollector("periodic", dir);
            collector.add(entry({name: "a", costUsd: 2.5, durationMs: 60_000}));
            const file = collector.finalize();
            expect(file, "finalize did not return a file path").toBeTruthy();
            const name = file!.split("/").pop()!;
            expect(name, "final file name does not include the tier").toContain("-periodic-");
            expect(name.endsWith(".json")).toBe(true);

            const result = JSON.parse(readFileSync(file!, "utf8")) as EvalResult;
            expect(result.partial, "final file retains the partial marker").toBeUndefined();
            expect(result.wallClockMs, "final file has no wall-clock duration")
                .toBeGreaterThanOrEqual(0);
            expect(result.totalCostUsd).toBeCloseTo(2.5, 5);
            expect(result.tier).toBe("periodic");
            expect(result.schemaVersion).toBe(EVAL_SCHEMA_VERSION);
        });
    });

    test("adds a suffix when two runs finalize in the same second", () => {
        withHome((dir) => {
            const firstCollector = new EvalCollector("gate", dir);
            firstCollector.add(entry({name: "first-run", costUsd: 1.0}));
            const firstFile = firstCollector.finalize();

            const secondCollector = new EvalCollector("gate", dir);
            secondCollector.add(entry({name: "second-run", costUsd: 2.0}));
            const secondFile = secondCollector.finalize();

            expect(firstFile).not.toBe(secondFile);
            const files = readdirSync(dir).filter((file) => !file.startsWith("_partial"));
            expect(files, "two runs did not leave two final files").toHaveLength(2);
            const first = JSON.parse(readFileSync(firstFile!, "utf8")) as EvalResult;
            const second = JSON.parse(readFileSync(secondFile!, "utf8")) as EvalResult;
            expect(first.tests[0]!.name).toBe("first-run");
            expect(second.tests[0]!.name).toBe("second-run");
        });
    });

    test("finds and compares the first of two finalized runs", () => {
        withHome((dir) => {
            const firstCollector = new EvalCollector("gate", dir);
            firstCollector.add(entry({name: "same-test", passed: false}));
            const firstFile = firstCollector.finalize()!;

            const secondCollector = new EvalCollector("gate", dir);
            secondCollector.add(entry({name: "same-test", passed: true}));
            const secondFile = secondCollector.finalize()!;

            const previous = findPreviousRun(dir, "gate", "main", secondFile, [entry({name: "same-test"})]);
            expect(previous, "previous run was not found").toBe(firstFile);
            const comparison = compareRuns(
                JSON.parse(readFileSync(previous!, "utf8")) as EvalResult,
                JSON.parse(readFileSync(secondFile, "utf8")) as EvalResult,
                previous!,
                secondFile,
            );
            expect(comparison.improved, "fixed test was not classified as improved").toBe(1);
        });
    });

    test("does not write a file when no tests were collected", () => {
        withHome((dir) => {
            expect(new EvalCollector("gate", dir).finalize()).toBeNull();
            expect(existsSync(dir) && readdirSync(dir).length > 0).toBe(false);
        });
    });

    test("finalizes only once", () => {
        withHome((dir) => {
            const collector = new EvalCollector("gate", dir);
            collector.add(entry({name: "a"}));
            expect(collector.finalize()).toBeTruthy();
            expect(collector.finalize(), "second finalize call was not a no-op").toBeNull();
            mkdirSync(dir, {recursive: true});
            expect(readdirSync(dir).filter((file) => !file.startsWith("_partial")))
                .toHaveLength(1);
        });
    });
});

describe("result formatting", () => {
    test("lists every test and the result file path", () => {
        const summary = formatSummary(run({
            tests: [entry({name: "alpha"}), entry({name: "beta", passed: false})],
        }), "/tmp/x.json");
        expect(summary).toContain("alpha");
        expect(summary).toContain("beta");
        expect(summary).toContain("/tmp/x.json");
        expect(summary).toContain("1/2 passed");
    });

    test("formats a comparison without differences", () => {
        const same = [entry({name: "a"})];
        expect(() => formatComparison(compareRuns(
            run({tests: same}),
            run({tests: same}),
            "b",
            "a",
        ))).not.toThrow();
    });

    test("truncates a long Unicode test name", () => {
        const longName = "很长的名字".repeat(20);
        const summary = formatSummary(run({tests: [entry({name: longName})]}), "/tmp/x.json");
        expect(summary).toContain("...");
        expect(
            summary.split("\n").every((line) => line.length < 200),
            "formatted output contains an excessively long line",
        ).toBe(true);
    });
});
