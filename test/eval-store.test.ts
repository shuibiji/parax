/**
 * @fileoverview 付费跑结果存储的契约。免费,纯函数 + 隔离 HOME 的真落盘。
 *
 * 分两层,与参考实现同一个分法:
 *   - 比较/评语/预算回归是**纯函数**,用合成数据验,不碰盘;
 *   - 收集器真写文件,但 HOME 指向 mktemp(记忆 hermetic-home-for-bin-smoke-tests:
 *     projectDir 走 ~/.parax 靠 homedir(),不隔离会写进用户真数据)。
 *
 * ## 为什么每条都要验
 *
 * 这套东西的用途是"下次跑完能看出变好还是变坏"。判据自己错了,得出的结论就是
 * 反的 —— 而它给的又恰恰是"要不要立刻动手"的信号。比测试本身错得更贵。
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {recordEval} from "./helpers/e2e-fixture.ts";
import {
    EvalCollector, EVAL_SCHEMA_VERSION, commentary, compareRuns, countTools, evalDir,
    findBudgetRegressions, findPreviousRun, formatComparison, formatSummary,
    type EvalResult, type EvalTestEntry,
} from "./helpers/eval-store.ts";

/** 造一条用例结果。只填关心的字段,其余给稳定缺省。 */
function entry(over: Partial<EvalTestEntry> & {name: string}): EvalTestEntry {
    return {
        suite: "test/x.test.ts", passed: true, durationMs: 10_000, costUsd: 1.0,
        turnsUsed: 10, toolCounts: {Read: 5, Bash: 5},
        ...over,
    };
}

/** 造一次跑的结果。 */
function run(over: Partial<EvalResult> & {tests: EvalTestEntry[]}): EvalResult {
    const passed = over.tests.filter((t) => t.passed).length;
    return {
        schemaVersion: EVAL_SCHEMA_VERSION, version: "0.1.0", branch: "main",
        gitSha: "abc1234", timestamp: "2026-07-28T10:00:00.000Z", hostname: "h",
        tier: "gate", totalTests: over.tests.length, passed,
        failed: over.tests.length - passed,
        totalCostUsd: over.tests.reduce((s, t) => s + t.costUsd, 0),
        totalDurationMs: over.tests.reduce((s, t) => s + t.durationMs, 0),
        ...over,
    };
}

describe("eval 结果目录", () => {
    test("返回能被文件 API 直接使用的主目录绝对路径", () => {
        expect(evalDir()).toStartWith(join(homedir(), ".parax", "projects"));
        expect(evalDir()).not.toStartWith("~");
    });
});

describe("数工具调用", () => {
    test("按工具名累计", () => {
        expect(countTools([{tool: "Read"}, {tool: "Bash"}, {tool: "Read"}]))
            .toEqual({Read: 2, Bash: 1});
    });
    test("空列表是空对象，不是抛错", () => {
        expect(countTools([])).toEqual({});
    });
});

describe("比较两次跑", () => {
    test("上次挂这次过 = 修好了；反过来 = 回归", () => {
        const before = run({tests: [entry({name: "a", passed: false}), entry({name: "b", passed: true})]});
        const after = run({tests: [entry({name: "a", passed: true}), entry({name: "b", passed: false})]});
        const c = compareRuns(before, after, "b.json", "a.json");
        expect(c.improved).toBe(1);
        expect(c.regressed).toBe(1);
        expect(c.deltas.find((d) => d.name === "a")?.change).toBe("improved");
        expect(c.deltas.find((d) => d.name === "b")?.change).toBe("regressed");
    });

    test("上次有这次没有的用例，标成「已消失」而不是悄悄不见", () => {
        // 改名字就是这个效果。不标出来的话,一条用例被删了没人知道。
        const before = run({tests: [entry({name: "老名字"})]});
        const after = run({tests: [entry({name: "新名字"})]});
        const c = compareRuns(before, after, "b", "a");
        expect(c.deltas.map((d) => d.name).sort()).toEqual(["新名字", "老名字（已消失）"]);
    });

    test("这次新增的用例不算回归（上次没数据）", () => {
        const c = compareRuns(run({tests: []}), run({tests: [entry({name: "新的", passed: false})]}), "b", "a");
        expect(c.regressed).toBe(0);
        expect(c.unchanged).toBe(1);
    });

    test("工具调用总数与逐工具明细都算得对", () => {
        const before = run({tests: [entry({name: "a", toolCounts: {Read: 3, Bash: 2}})]});
        const after = run({tests: [entry({name: "a", toolCounts: {Read: 3, Bash: 9, Write: 1}})]});
        const c = compareRuns(before, after, "b", "a");
        expect(c.toolsBefore).toBe(5);
        expect(c.toolsAfter).toBe(13);
        // 只列**变了的**,没变的 Read 不该出现 —— 否则噪音淹掉信号
        expect(c.toolBreakdown).toEqual({Bash: [2, 9], Write: [0, 1]});
    });

    test("花费与耗时的差额", () => {
        const before = run({tests: [entry({name: "a", costUsd: 1.0, durationMs: 10_000})]});
        const after = run({tests: [entry({name: "a", costUsd: 2.5, durationMs: 4_000})]});
        const c = compareRuns(before, after, "b", "a");
        expect(c.costDelta).toBeCloseTo(1.5, 5);
        expect(c.durationDelta).toBe(-6_000);
    });
});

describe("缺失用量", () => {
    test("没有 result 事件时显示未知，不计算花费变化", () => {
        const known = run({tests: [entry({name: "a", costUsd: 1, turnsUsed: 4})]});
        const unknown = run({
            tests: [entry({name: "a", costUsd: 0, turnsUsed: 0, usageReported: false})],
            usageComplete: false,
        });

        const comparison = compareRuns(known, unknown, "before.json", "after.json");
        expect(comparison.costDelta).toBeNull();
        expect(formatComparison(comparison)).toContain("用量未知");
        const summary = formatSummary(unknown, "result.json");
        expect(summary).toContain("用量未知");
        expect(summary).not.toContain("$0.00");
    });
});

describe("把数字翻成人话", () => {
    test("回归排在最前面 —— 那是唯一要立刻动手的", () => {
        const before = run({tests: [entry({name: "挂了的", passed: true}), entry({name: "修好的", passed: false})]});
        const after = run({tests: [entry({name: "挂了的", passed: false}), entry({name: "修好的", passed: true})]});
        const notes = commentary(compareRuns(before, after, "b", "a"));
        expect(notes[0], `第一条该是回归，实际是：${notes[0]}`).toContain("回归");
        expect(notes.some((n) => n.includes("修好了"))).toBe(true);
    });

    test("轮次涨得多会被点出来，小波动不吵", () => {
        const big = compareRuns(
            run({tests: [entry({name: "a", turnsUsed: 10})]}),
            run({tests: [entry({name: "a", turnsUsed: 20})]}), "b", "a");
        expect(commentary(big).some((n) => n.includes("多跑 10 轮"))).toBe(true);

        // 10 → 11：只涨 10%，不到 20% 阈值，不该吵
        const small = compareRuns(
            run({tests: [entry({name: "a", turnsUsed: 10})]}),
            run({tests: [entry({name: "a", turnsUsed: 11})]}), "b", "a");
        expect(commentary(small).some((n) => n.includes("轮"))).toBe(false);
    });

    test("花费涨幅要同时过百分比和绝对值两道门", () => {
        // $1.00 → $2.00：+100%、+$1.00，两道都过
        const loud = compareRuns(
            run({tests: [entry({name: "a", costUsd: 1.0})]}),
            run({tests: [entry({name: "a", costUsd: 2.0})]}), "b", "a");
        expect(commentary(loud).some((n) => n.includes("贵了"))).toBe(true);

        // $0.01 → $0.02：+100% 但只多 1 分钱，绝对值不到 $0.05，不该吵
        const quiet = compareRuns(
            run({tests: [entry({name: "a", costUsd: 0.01})]}),
            run({tests: [entry({name: "a", costUsd: 0.02})]}), "b", "a");
        expect(commentary(quiet).some((n) => n.includes("贵了"))).toBe(false);
    });

    test("本次仍有失败时不说没有回归", () => {
        const failing = [
            entry({name: "a", passed: false}),
            entry({name: "b", passed: false}),
            entry({name: "c", passed: false}),
        ];
        const notes = commentary(compareRuns(run({tests: failing}), run({tests: failing}), "b", "a"));
        expect(notes.some((n) => n.includes("仍有 3 条未通过"))).toBe(true);
        expect(notes.some((n) => n.includes("没有回归"))).toBe(false);
    });

    test("三条以上全稳时给一句「很稳」，而不是什么都不说", () => {
        const same = [entry({name: "a"}), entry({name: "b"}), entry({name: "c"})];
        const notes = commentary(compareRuns(run({tests: same}), run({tests: same}), "b", "a"));
        expect(notes.some((n) => n.includes("很稳"))).toBe(true);
    });
});

describe("预算回归", () => {
    test("工具调用翻倍以上算回归", () => {
        const c = compareRuns(
            run({tests: [entry({name: "a", toolCounts: {Read: 10}})]}),
            run({tests: [entry({name: "a", toolCounts: {Read: 25}})]}), "b", "a");
        const r = findBudgetRegressions(c);
        expect(r).toHaveLength(1);
        expect(r[0]!.metric).toBe("tools");
        expect(r[0]!.ratio).toBeCloseTo(2.5, 5);
    });

    test("小数字不报 —— 1→3 是三倍但没意义", () => {
        const c = compareRuns(
            run({tests: [entry({name: "a", toolCounts: {Read: 1}, turnsUsed: 1})]}),
            run({tests: [entry({name: "a", toolCounts: {Read: 3}, turnsUsed: 3})]}), "b", "a");
        expect(findBudgetRegressions(c)).toEqual([]);
    });

    test("轮次也管", () => {
        const c = compareRuns(
            run({tests: [entry({name: "a", turnsUsed: 10, toolCounts: {}})]}),
            run({tests: [entry({name: "a", turnsUsed: 30, toolCounts: {}})]}), "b", "a");
        expect(findBudgetRegressions(c).map((x) => x.metric)).toEqual(["turns"]);
    });

    test("倍数上限可调", () => {
        const c = compareRuns(
            run({tests: [entry({name: "a", toolCounts: {Read: 10}})]}),
            run({tests: [entry({name: "a", toolCounts: {Read: 15}})]}), "b", "a");
        expect(findBudgetRegressions(c), "1.5 倍不到默认的 2 倍").toEqual([]);
        expect(findBudgetRegressions(c, {ratioCap: 1.2}), "上限调到 1.2 就该报").toHaveLength(1);
    });
});

describe("找上一次的结果文件", () => {
    const withDir = (fn: (dir: string) => void): void => {
        const dir = mkdtempSync(join(tmpdir(), "parax-evaldir-"));
        try { fn(dir); } finally { rmSync(dir, {recursive: true, force: true}); }
    };
    const put = (dir: string, name: string, d: Partial<EvalResult>): void =>
        writeFileSync(join(dir, name), JSON.stringify({tier: "gate", branch: "main", timestamp: "", ...d}));

    test("优先同分支，没有才回落到最近的任意分支", () => {
        withDir((dir) => {
            put(dir, "a.json", {branch: "other", timestamp: "2026-07-28T12:00:00Z"});
            put(dir, "b.json", {branch: "main", timestamp: "2026-07-28T09:00:00Z"});
            // other 更新，但 main 同分支优先
            expect(findPreviousRun(dir, "gate", "main", "")).toBe(join(dir, "b.json"));
            // 找一个没有的分支 → 回落到最近的
            expect(findPreviousRun(dir, "gate", "nobody", "")).toBe(join(dir, "a.json"));
        });
    });

    test("档位不同的不算，增量文件不算，自己不跟自己比", () => {
        withDir((dir) => {
            put(dir, "gate.json", {tier: "gate", timestamp: "2026-07-28T10:00:00Z"});
            put(dir, "periodic.json", {tier: "periodic", timestamp: "2026-07-28T11:00:00Z"});
            put(dir, "_partial-gate.json", {tier: "gate", timestamp: "2026-07-28T12:00:00Z"});
            expect(findPreviousRun(dir, "gate", "main", ""), "跨档位或捡了增量文件")
                .toBe(join(dir, "gate.json"));
            expect(findPreviousRun(dir, "gate", "main", join(dir, "gate.json")), "把自己排除后没有别的")
                .toBeNull();
        });
    });

    test("目录不存在或全是坏文件时返回 null，不抛错", () => {
        expect(findPreviousRun("/nonexistent-dir-xyz", "gate", "main", "")).toBeNull();
        withDir((dir) => {
            writeFileSync(join(dir, "bad.json"), "{ 这不是 json");
            expect(findPreviousRun(dir, "gate", "main", "")).toBeNull();
        });
    });
});

describe("用量状态接入收集器", () => {
    test("recordEval 保留 CLI 未上报状态", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-eval-usage-"));
        try {
            const collector = new EvalCollector("gate", join(dir, "evals"));
            recordEval(collector, {
                name: "early-stop",
                suite: "pipeline-handoffs",
                passed: true,
                result: {
                    costUsd: 0, duration: 1000, turnsUsed: 0, usageReported: false,
                    exitReason: "stopped_early", model: "fixture-response-model", toolCalls: [],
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

describe("收集器真落盘（隔离 HOME）", () => {
    const withHome = (fn: (dir: string) => void): void => {
        const dir = mkdtempSync(join(tmpdir(), "parax-evalcol-"));
        try { fn(join(dir, "evals")); } finally { rmSync(dir, {recursive: true, force: true}); }
    };

    test("每加一条就落一次增量 —— 跑一半崩了也留得住", () => {
        withHome((dir) => {
            const c = new EvalCollector("gate", dir);
            c.add(entry({name: "第一条"}));
            const p = join(dir, "_partial-gate.json");
            expect(existsSync(p), "加完第一条就该有增量文件").toBe(true);
            const d1 = JSON.parse(readFileSync(p, "utf8")) as EvalResult;
            expect(d1.partial, "增量文件必须自报是半截的").toBe(true);
            expect(d1.tests).toHaveLength(1);

            c.add(entry({name: "第二条"}));
            expect((JSON.parse(readFileSync(p, "utf8")) as EvalResult).tests).toHaveLength(2);
        });
    });

    test("增量落盘后不留 .tmp 残骸，内容是完整 JSON", () => {
        withHome((dir) => {
            const c = new EvalCollector("gate", dir);
            for (let i = 0; i < 5; i++) { c.add(entry({name: `第${i}条`})); }
            const left = readdirSync(dir);
            expect(left.filter((f) => f.endsWith(".tmp")), "留下了 .tmp 残骸").toEqual([]);
            const raw = readFileSync(join(dir, "_partial-gate.json"), "utf8");
            expect(() => JSON.parse(raw), "增量文件不是完整 JSON").not.toThrow();
            expect((JSON.parse(raw) as EvalResult).tests).toHaveLength(5);
        });
    });

    test("增量写走的是 tmp + rename（源码层守卫，行为层验不了）", () => {
        // **这条为什么只能查源码**：直接 writeFileSync 与 tmp+rename，写完之后的
        // 最终状态**完全一样** —— 文件都在、内容都完整、都没有 .tmp 残留。
        // 区别只存在于"写到一半进程被杀"那一瞬间，而那一瞬间测试里造不出来。
        // 实测过：把实现改成直接写，上面那条行为测试照样全绿。
        //
        // 所以这里退到源码层，钉住**机制**本身。手法与
        // test/exit-plan-mode-gate.test.ts 守生成器源码同源：产物看不出来的差别，
        // 就去守造它的那段代码。
        const src = readFileSync(join(import.meta.dir, "helpers", "eval-store.ts"), "utf8");
        const fn = src.slice(src.indexOf("private savePartial()"), src.indexOf("private snapshot("));
        expect(fn.length, "找不到 savePartial 的函数体").toBeGreaterThan(0);
        expect(fn, "增量写不再用临时文件").toContain("const tmp = `${path}.tmp`");
        expect(fn, "增量写不再 rename 到位 —— 崩在写一半时会留下半截文件").toContain("renameSync(tmp, path)");
        expect(fn.includes("writeFileSync(path"),
            "直接往正式路径写了 —— 那就不是原子写").toBe(false);
    });

    test("收尾写正式文件，文件名带版本、分支、档位、时间戳", () => {
        withHome((dir) => {
            const c = new EvalCollector("periodic", dir);
            c.add(entry({name: "a", costUsd: 2.5, durationMs: 60_000}));
            const file = c.finalize();
            expect(file, "收尾该返回文件路径").toBeTruthy();
            const name = file!.split("/").pop()!;
            expect(name, "文件名里没有档位").toContain("-periodic-");
            expect(name.endsWith(".json")).toBe(true);

            const d = JSON.parse(readFileSync(file!, "utf8")) as EvalResult;
            expect(d.partial, "正式文件不该带 partial 标记").toBeUndefined();
            expect(d.wallClockMs, "正式文件该有墙钟时间").toBeGreaterThanOrEqual(0);
            expect(d.totalCostUsd).toBeCloseTo(2.5, 5);
            expect(d.tier).toBe("periodic");
            expect(d.schemaVersion).toBe(EVAL_SCHEMA_VERSION);
        });
    });

    test("同一秒内跑两次不互相覆盖 —— 撞名要加序号", () => {
        // 端到端验接线时实测撞上过：参考实现的时间戳只到**分钟**
        // （`.slice(0, 15)`），同一分钟跑两次，第二次覆盖第一次，
        // 而"跟上一次比"又找不到被覆盖的那份，于是显示"第一次跑，没有可比对象"。
        // parax 改到秒并加序号。这条钉住两件事：两份都在、内容各是各的。
        withHome((dir) => {
            const a = new EvalCollector("gate", dir);
            a.add(entry({name: "第一轮", costUsd: 1.0}));
            const fa = a.finalize();

            const b = new EvalCollector("gate", dir);
            b.add(entry({name: "第二轮", costUsd: 2.0}));
            const fb = b.finalize();

            expect(fa).not.toBe(fb);
            const files = readdirSync(dir).filter((f) => !f.startsWith("_partial"));
            expect(files, "两次跑该留下两份，不该互相覆盖").toHaveLength(2);
            // 内容各是各的
            const ra = JSON.parse(readFileSync(fa!, "utf8")) as EvalResult;
            const rb = JSON.parse(readFileSync(fb!, "utf8")) as EvalResult;
            expect(ra.tests[0]!.name).toBe("第一轮");
            expect(rb.tests[0]!.name).toBe("第二轮");
        });
    });

    test("第二次跑能找到第一次并比出来", () => {
        // 撞名 bug 的直接后果就是这条失效：文件被覆盖，"上一次"就消失了。
        withHome((dir) => {
            const a = new EvalCollector("gate", dir);
            a.add(entry({name: "同名用例", passed: false}));
            const fa = a.finalize()!;

            const b = new EvalCollector("gate", dir);
            b.add(entry({name: "同名用例", passed: true}));
            const fb = b.finalize()!;

            const prev = findPreviousRun(dir, "gate", "main", fb);
            expect(prev, "找不到上一次 —— 多半是被覆盖了").toBe(fa);
            const c = compareRuns(
                JSON.parse(readFileSync(prev!, "utf8")) as EvalResult,
                JSON.parse(readFileSync(fb, "utf8")) as EvalResult, prev!, fb);
            expect(c.improved, "挂→过该被认成修好了").toBe(1);
        });
    });

    test("一条用例都没有时不写文件 —— 免得留下一堆空壳", () => {
        withHome((dir) => {
            expect(new EvalCollector("gate", dir).finalize()).toBeNull();
            expect(existsSync(dir) && readdirSync(dir).length > 0).toBe(false);
        });
    });

    test("收尾只生效一次，重复调用不再写", () => {
        withHome((dir) => {
            const c = new EvalCollector("gate", dir);
            c.add(entry({name: "a"}));
            expect(c.finalize()).toBeTruthy();
            expect(c.finalize(), "第二次收尾该是空操作").toBeNull();
            mkdirSync(dir, {recursive: true});
            expect(readdirSync(dir).filter((f) => !f.startsWith("_partial"))).toHaveLength(1);
        });
    });
});

describe("排版函数不炸", () => {
    test("结果表把每条都列出来，并带上文件路径", () => {
        const s = formatSummary(run({tests: [entry({name: "甲"}), entry({name: "乙", passed: false})]}), "/tmp/x.json");
        expect(s).toContain("甲");
        expect(s).toContain("乙");
        expect(s).toContain("/tmp/x.json");
        expect(s).toContain("1/2 过");
    });

    test("对比表在零差异时也能出，不抛错", () => {
        const same = [entry({name: "a"})];
        expect(() => formatComparison(compareRuns(run({tests: same}), run({tests: same}), "b", "a"))).not.toThrow();
    });

    test("超长用例名被截断，不撑破表格", () => {
        const long = "很长的名字".repeat(20);
        const s = formatSummary(run({tests: [entry({name: long})]}), "/tmp/x.json");
        expect(s).toContain("...");
        expect(s.split("\n").every((l) => l.length < 200), "有行长得离谱").toBe(true);
    });
});
