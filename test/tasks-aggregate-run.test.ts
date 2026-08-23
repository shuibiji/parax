/**
 * @fileoverview 把聚合段的 bash **抽出来真跑** —— 验规模汇总与 OVERWRITE 闸接得上。
 *
 * 上面那些 `tasks-section.test.ts` 的判据只证明"散文里写了这些字"。
 * 这一份证明**那段 bash 跑起来真是那个结果**：喂合成的 tasks-*.jsonl，
 * 看汇总数对不对、首行形状对不对、闸判成覆盖还是不覆盖。
 *
 * ## 为什么非跑不可
 *
 * 2026-08-06 给渲染结果前面加了一行 `**Scope:** …` 汇总。下游那道 OVERWRITE 闸
 * 原本判的是「首行是不是 `- [ ]`」—— **不一起改，真任务列表会被判成降级提示，
 * 整个覆盖动作静默停掉**：plan.md 里的任务清单再也不更新，而且不报错。
 *
 * 这种「改了 A 忘了 B」在纯散文断言下看不出来 —— 两处的字都还在，
 * 只是合起来不成立。所以这一份跑真的。
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {genTasksSectionAggregate} from "../scripts/resolvers/gen-tasks-section.ts";

const ROOT = join(import.meta.dir, "..");

/** 从聚合段散文里抽出那个 bash 围栏块 —— 跑的是**真文本**，不是复制品。 */
function aggregateBash(): string {
    const out = genTasksSectionAggregate();
    const m = out.match(/```bash\n([\s\S]*?)\n```/);
    if (!m) { throw new Error("聚合段里找不到 bash 围栏块 —— 判据锚点变了"); }
    return m[1]!.replace(/\$\{PARAX_ROOT\}/g, ROOT);
}

function git(...args: string[]): string {
    return (spawnSync("git", args, {cwd: ROOT, encoding: "utf8"}).stdout ?? "").trim();
}

/** 造 N 条任务，跑真 bash，回收 $AGG 与 $OVERWRITE。 */
function runAggregate(tasks: Array<Record<string, unknown>>): {agg: string; overwrite: string} {
    const home = mkdtempSync(join(tmpdir(), "parax-agg-"));
    try {
        const slug = (spawnSync("bun", [join(ROOT, "bin", "parax-slug.ts")], {
            cwd: ROOT, encoding: "utf8", env: {...process.env, HOME: home},
        }).stdout ?? "unknown").trim();
        const dir = join(home, ".parax", "projects", slug);
        mkdirSync(dir, {recursive: true});
        const plan = join(home, "selected-plan.md");
        writeFileSync(plan, "# Selected plan\n");
        writeFileSync(
            join(dir, "tasks-plan-eng-review-20260806-000000.jsonl"),
            tasks.map((t) => JSON.stringify(t)).join("\n") + (tasks.length ? "\n" : ""),
        );
        const script = `PLAN_FILE=${JSON.stringify(plan)}\n${aggregateBash()}\nprintf '%s' "$AGG" > "${home}/agg.txt"\necho "$OVERWRITE" > "${home}/ow.txt"\n`;
        const r = spawnSync("bash", ["-c", script], {
            cwd: ROOT, encoding: "utf8", timeout: 60_000,
            env: {...process.env, HOME: home},
        });
        if (r.status !== 0) { throw new Error(`聚合 bash 非零退出：${r.stderr}`); }
        return {
            agg: (spawnSync("cat", [join(home, "agg.txt")], {encoding: "utf8"}).stdout ?? ""),
            overwrite: (spawnSync("cat", [join(home, "ow.txt")], {encoding: "utf8"}).stdout ?? "").trim(),
        };
    } finally {
        rmSync(home, {recursive: true, force: true});
    }
}

/** 一条任务记录：分支与 commit 必须跟真仓库对上，否则会被窗口过滤掉。 */
function task(over: Record<string, unknown> = {}): Record<string, unknown> {
    const branchKey = (spawnSync("bun", [
        join(ROOT, "bin", "parax-slug.ts"), "branch", git("branch", "--show-current") || "unknown",
    ], {cwd: ROOT, encoding: "utf8"}).stdout ?? "").trim();
    return {
        phase: "plan-eng-review", plan: "selected-plan.md", run_id: "20260806T000000Z-1",
        branch: branchKey, commit: git("rev-parse", "HEAD"),
        id: "T1", priority: "P2", component: "resolvers",
        files: ["a.ts"], title: "do a thing",
        source_finding: "found it", verify: "bun test", ...over,
    };
}

describe("★ 规模汇总：数从已有字段算出来，不是估的", () => {
    test("★ 条数、各优先级、去重文件数都对得上", () => {
        const {agg} = runAggregate([
            task({id: "T1", priority: "P1", files: ["a.ts", "b.ts"]}),
            task({id: "T2", priority: "P2", files: ["b.ts"]}),
            task({id: "T3", priority: "P2", files: ["c.ts"]}),
            task({id: "T4", priority: "P3", files: ["a.ts"]}),
        ]);
        // 4 条；P1×1 P2×2 P3×1；文件去重后 a/b/c = 3 个
        expect(agg, `汇总行不对。实际输出：\n${agg}`)
            .toContain("**Scope:** 4 tasks · 1 P1 / 2 P2 / 1 P3 · 3 files touched");
    });

    test("★ 文件真的去重 —— 同一个文件被两条任务碰到只算一次", () => {
        const {agg} = runAggregate([
            task({id: "T1", files: ["same.ts"]}),
            task({id: "T2", files: ["same.ts"]}),
        ]);
        expect(agg, `没去重。实际：\n${agg}`).toContain("· 1 files touched");
    });
});

describe("★ 流程衔接：加了汇总行之后，下游那道闸还认得出真列表", () => {
    test("★ 真任务列表 → OVERWRITE=1", () => {
        // 这条是这份测试存在的理由。闸原本判首行是不是 `- [ ]`，
        // 加汇总行之后不一起改，真列表会被判成降级提示 ——
        // plan.md 里的任务清单再也不更新，而且不报错。
        const {agg, overwrite} = runAggregate([task()]);
        expect(agg.startsWith("**Scope:**"), `首行不是汇总行：${agg.slice(0, 40)}`).toBe(true);
        expect(overwrite, "真任务列表被判成不覆盖 —— 任务清单从此不再更新，且静默")
            .toBe("1");
    });

    test("★ 没有任何任务文件 → OVERWRITE=0，不许拿空东西去覆盖", () => {
        const {agg, overwrite} = runAggregate([]);
        expect(overwrite, `空结果却判了覆盖 —— 会把已有清单清空。AGG=${agg}`).toBe("0");
    });

    test("★ 记录残缺（缺 id）→ OVERWRITE=0，拒绝拿坏数据覆盖好数据", () => {
        const bad = task(); delete bad["id"];
        const {agg, overwrite} = runAggregate([bad]);
        expect(agg, "没走 MALFORMED 分支").toContain("MALFORMED");
        expect(overwrite, "残缺记录居然判了覆盖").toBe("0");
    });

    test("★ 汇总行仍在任务列表之前 —— 顺序反了读的人先看到细节再看到规模", () => {
        const {agg} = runAggregate([task({id: "T1"}), task({id: "T2", priority: "P1"})]);
        const scope = agg.indexOf("**Scope:**");
        const first = agg.indexOf("- [ ] **T");
        expect(scope, "找不到汇总行").toBeGreaterThanOrEqual(0);
        expect(first, "找不到任务行").toBeGreaterThan(scope);
    });
});
