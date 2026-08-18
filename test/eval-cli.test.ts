/**
 * @fileoverview 三个看结果的命令：eval:list / eval:compare / eval:summary。免费。
 *
 * 这些命令给的是"要不要立刻动手"的信号。参数解析或聚合算错了，它不会报错，
 * 只会给出**看起来合理但方向相反**的结论 —— 比测试本身错更危险。
 *
 * 用真文件跑（写在 mktemp 里），不打桩：这些函数的活就是读盘，桩掉就什么都没验。
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {formatRuns, loadRuns, parseListArgs} from "../scripts/eval-list.ts";
import {pickPair, resolveEvalPath} from "../scripts/eval-compare.ts";
import {aggregate, formatStats} from "../scripts/eval-summary.ts";
import type {EvalResult, EvalTestEntry} from "./helpers/eval-store.ts";

const withDir = (fn: (dir: string) => void): void => {
    const dir = mkdtempSync(join(tmpdir(), "parax-evalcli-"));
    try { fn(dir); } finally { rmSync(dir, {recursive: true, force: true}); }
};

function t(name: string, passed: boolean, cost = 1, turns = 10): EvalTestEntry {
    return {name, suite: "s.ts", passed, durationMs: turns * 1000, costUsd: cost,
            turnsUsed: turns, toolCounts: {Read: 2}};
}

/** 写一份记录文件。文件名带时间戳，与真实落盘同形。 */
function put(dir: string, file: string, over: Partial<EvalResult> & {tests: EvalTestEntry[]}): string {
    const passed = over.tests.filter((x) => x.passed).length;
    const full: EvalResult = {
        schemaVersion: 1, version: "0.1.0", branch: "main", gitSha: "abc",
        timestamp: "2026-07-28T10:00:00.000Z", hostname: "h", tier: "gate",
        totalTests: over.tests.length, passed, failed: over.tests.length - passed,
        totalCostUsd: over.tests.reduce((s, x) => s + x.costUsd, 0),
        totalDurationMs: over.tests.reduce((s, x) => s + x.durationMs, 0),
        ...over,
    };
    const p = join(dir, file);
    writeFileSync(p, JSON.stringify(full, null, 2));
    return p;
}

describe("eval:list 的参数解析", () => {
    test("三个开关都认，值跟在后面", () => {
        expect(parseListArgs(["--branch", "feat/x", "--tier", "periodic", "--limit", "5"]))
            .toEqual({branch: "feat/x", tier: "periodic", limit: 5});
    });
    test("不传时给缺省：不筛分支、不筛档位、显示 20 条", () => {
        expect(parseListArgs([])).toEqual({branch: null, tier: null, limit: 20});
    });
    test("--limit 给了垃圾值时保持缺省，而不是变成 0 或 NaN", () => {
        // 变成 0 会显示空表，变成 NaN 会 slice 出空数组 —— 两种都是静默失效
        expect(parseListArgs(["--limit", "abc"]).limit).toBe(20);
        expect(parseListArgs(["--limit", "-3"]).limit).toBe(20);
        expect(parseListArgs(["--limit"]).limit).toBe(20);
    });
});

describe("eval:list 读盘", () => {
    test("按时间倒序，最新的在最前", () => {
        withDir((dir) => {
            put(dir, "a.json", {timestamp: "2026-07-28T09:00:00Z", tests: [t("x", true)]});
            put(dir, "b.json", {timestamp: "2026-07-28T11:00:00Z", tests: [t("x", true)]});
            expect(loadRuns(dir).map((r) => r.file)).toEqual(["b.json", "a.json"]);
        });
    });

    test("增量文件不算，坏文件跳过而不是整张表作废", () => {
        withDir((dir) => {
            put(dir, "good.json", {tests: [t("x", true)]});
            writeFileSync(join(dir, "_partial-gate.json"), JSON.stringify({tier: "gate", tests: []}));
            writeFileSync(join(dir, "broken.json"), "{ 这不是 json");
            expect(loadRuns(dir).map((r) => r.file)).toEqual(["good.json"]);
        });
    });

    test("按分支、按档位筛得动", () => {
        withDir((dir) => {
            put(dir, "a.json", {branch: "main", tier: "gate", tests: [t("x", true)]});
            put(dir, "b.json", {branch: "feat", tier: "gate", tests: [t("x", true)]});
            put(dir, "c.json", {branch: "main", tier: "periodic", tests: [t("x", true)]});
            expect(loadRuns(dir, {branch: "main"}).map((r) => r.file).sort()).toEqual(["a.json", "c.json"]);
            expect(loadRuns(dir, {tier: "periodic"}).map((r) => r.file)).toEqual(["c.json"]);
        });
    });

    test("目录不存在时返回空数组，不抛错", () => {
        expect(loadRuns("/nonexistent-xyz")).toEqual([]);
    });

    test("排版：有挂掉的那次行首带 !，没记录时给上手提示", () => {
        withDir((dir) => {
            put(dir, "a.json", {tests: [t("x", true), t("y", false)]});
            const s = formatRuns(loadRuns(dir), 20);
            expect(s.split("\n").some((l) => l.startsWith("!")), "有用例挂了却没标出来").toBe(true);
        });
        expect(formatRuns([], 20)).toContain("PARAX_EVALS=1");
    });

    test("用量不完整时显示未知，旧记录仍显示已知花费", () => {
        withDir((dir) => {
            put(dir, "unknown.json", {
                timestamp: "2026-07-28T11:00:00Z",
                usageComplete: false,
                tests: [t("unknown", true, 0, 0)],
            });
            put(dir, "legacy.json", {
                timestamp: "2026-07-28T09:00:00Z",
                tests: [t("legacy", true, 2, 2)],
            });

            const output = formatRuns(loadRuns(dir), 20);
            expect(output).toContain("未知");
            expect(output).not.toContain("$0.00");
            expect(output).toContain("$2.00");
            expect(output).toContain("累计花费：用量未知");
        });
    });
});

describe("eval:compare 挑文件", () => {
    test("给两个文件名就用那两个", () => {
        withDir((dir) => {
            const p = pickPair(dir, ["a.json", "b.json"]);
            expect(p).toEqual({before: join(dir, "a.json"), after: join(dir, "b.json")});
        });
    });

    test("给一个文件就找它的前一次", () => {
        withDir((dir) => {
            put(dir, "old.json", {timestamp: "2026-07-28T09:00:00Z", tests: [t("x", true)]});
            const newer = put(dir, "new.json", {timestamp: "2026-07-28T11:00:00Z", tests: [t("x", true)]});
            expect(pickPair(dir, ["new.json"])).toEqual({before: join(dir, "old.json"), after: newer});
        });
    });

    test("不给参数时取**同档位**最近两次，不把 gate 和 periodic 混着比", () => {
        // 混着比是最坏的情况:两档跑的用例集不同,差额全是噪音,而它看起来像真的
        withDir((dir) => {
            put(dir, "g1.json", {tier: "gate", timestamp: "2026-07-28T08:00:00Z", tests: [t("x", true)]});
            put(dir, "g2.json", {tier: "gate", timestamp: "2026-07-28T09:00:00Z", tests: [t("x", true)]});
            put(dir, "p1.json", {tier: "periodic", timestamp: "2026-07-28T12:00:00Z", tests: [t("y", true)]});
            // 最新的是 periodic，所以按 periodic 找；只有一份 → 挑不出来
            expect(pickPair(dir, []), "只有一份 periodic 却硬凑了一对").toBeNull();
        });
    });

    test("同档位有两份时挑得出，且顺序是「旧 → 新」", () => {
        withDir((dir) => {
            put(dir, "g1.json", {tier: "gate", timestamp: "2026-07-28T08:00:00Z", tests: [t("x", true)]});
            put(dir, "g2.json", {tier: "gate", timestamp: "2026-07-28T09:00:00Z", tests: [t("x", true)]});
            expect(pickPair(dir, [])).toEqual({before: join(dir, "g1.json"), after: join(dir, "g2.json")});
        });
    });

    test("只有一份记录时返回 null，不拿它跟自己比", () => {
        withDir((dir) => {
            put(dir, "only.json", {tests: [t("x", true)]});
            expect(pickPair(dir, [])).toBeNull();
        });
    });

    test("绝对路径直接用，相对路径当成 eval 目录下的文件名", () => {
        expect(resolveEvalPath("/d", "/abs/x.json")).toBe("/abs/x.json");
        expect(resolveEvalPath("/d", "x.json")).toBe("/d/x.json");
    });
});

describe("eval:summary 聚合", () => {
    test("按用例名跨多次跑聚合，算出通过率与平均值", () => {
        withDir((dir) => {
            put(dir, "a.json", {timestamp: "2026-07-28T09:00:00Z",
                tests: [t("甲", true, 1, 10), t("乙", false, 2, 20)]});
            put(dir, "b.json", {timestamp: "2026-07-28T11:00:00Z",
                tests: [t("甲", true, 3, 30), t("乙", true, 2, 20)]});
            const s = aggregate(dir);
            const jia = s.find((x) => x.name === "甲")!;
            expect(jia.runs).toBe(2);
            expect(jia.passRate).toBe(1);
            expect(jia.avgCostUsd).toBeCloseTo(2, 5);
            expect(jia.avgTurns).toBeCloseTo(20, 5);
            const yi = s.find((x) => x.name === "乙")!;
            expect(yi.passRate).toBe(0.5);
        });
    });

    test("未上报用量不进入平均值", () => {
        withDir((dir) => {
            put(dir, "a.json", {
                usageComplete: false,
                tests: [{...t("甲", true, 0, 0), usageReported: false}],
            });
            const stats = aggregate(dir);
            expect(stats[0]!.usageSamples).toBe(0);
            expect(formatStats(stats)).toContain("未知");
            expect(formatStats(stats)).not.toContain("$0.00");
        });
    });

    test("轮次缺失时只显示已测花费，不把轮次写成 0", () => {
        withDir((dir) => {
            const measured = t("甲", true, 2, 0);
            delete measured.turnsUsed;
            put(dir, "a.json", {tests: [measured]});

            const stats = aggregate(dir);
            expect(stats[0]!.usageSamples).toBe(1);
            const output = formatStats(stats);
            expect(output).toMatch(/\$2\.00\s+未知\s+过/);
            expect(output).not.toMatch(/\$2\.00\s+0\s+过/);
        });
    });

    test("「最近一次」按时间戳取，不受文件读取顺序影响", () => {
        withDir((dir) => {
            // 名字上 z 在后，但时间更早 —— 最近一次该取 a.json 那次（过）
            put(dir, "z-old.json", {timestamp: "2026-07-28T08:00:00Z", tests: [t("甲", false)]});
            put(dir, "a-new.json", {timestamp: "2026-07-28T20:00:00Z", tests: [t("甲", true)]});
            expect(aggregate(dir).find((x) => x.name === "甲")!.lastPassed,
                "最近一次判错了 —— 多半是按文件名顺序取的").toBe(true);
        });
    });

    test("通过率低的排前面 —— 那才是要看的", () => {
        withDir((dir) => {
            put(dir, "a.json", {tests: [t("总是过", true), t("总是挂", false), t("一半", true)]});
            put(dir, "b.json", {tests: [t("总是过", true), t("总是挂", false), t("一半", false)]});
            expect(aggregate(dir).map((x) => x.name)).toEqual(["总是挂", "一半", "总是过"]);
        });
    });

    test("按档位筛", () => {
        withDir((dir) => {
            put(dir, "g.json", {tier: "gate", tests: [t("甲", true)]});
            put(dir, "p.json", {tier: "periodic", tests: [t("乙", true)]});
            expect(aggregate(dir, "periodic").map((x) => x.name)).toEqual(["乙"]);
        });
    });

    test("排版把「时好时坏」的单独点出来", () => {
        withDir((dir) => {
            put(dir, "a.json", {tests: [t("飘的", true), t("稳的", true)]});
            put(dir, "b.json", {tests: [t("飘的", false), t("稳的", true)]});
            const s = formatStats(aggregate(dir));
            expect(s).toContain("时好时坏");
            expect(s).toContain("飘的");
            // 稳的不该被点名
            expect(s.split("时好时坏")[1] ?? "").not.toContain("稳的");
        });
    });

    test("没记录时给上手提示，不是空白", () => {
        expect(formatStats([])).toContain("PARAX_EVALS=1");
    });
});
