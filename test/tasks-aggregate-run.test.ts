/**
 * @fileoverview 执行任务聚合脚本并验证规模汇总和覆盖判定
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {genTasksSectionAggregate} from "../scripts/resolvers/gen-tasks-section.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 提取任务聚合阶段的生产脚本
 * @returns 可执行 Bash 正文
 */
function aggregateBash(): string {
    const output = genTasksSectionAggregate();
    const match = output.match(/```bash\n([\s\S]*?)\n```/);
    if (!match) {
        throw new Error("Task aggregation Bash block is missing");
    }
    return match[1]!.replace(/\$\{PARAX_ROOT\}/g, ROOT);
}

/**
 * 运行 Git 命令
 * @param args Git 参数
 * @returns 标准输出
 */
function git(...args: string[]): string {
    return (spawnSync("git", args, {cwd: ROOT, encoding: "utf8"}).stdout ?? "").trim();
}

/**
 * 用合成任务执行生产聚合脚本
 * @param tasks 任务记录
 * @returns 聚合正文和覆盖标记
 */
function runAggregate(tasks: Array<Record<string, unknown>>): {agg: string; overwrite: string} {
    const home = mkdtempSync(join(tmpdir(), "parax-agg-"));
    try {
        const slug = (spawnSync("bun", [join(ROOT, "bin", "parax-slug.ts")], {
            cwd: ROOT,
            encoding: "utf8",
            env: {...process.env, HOME: home},
        }).stdout ?? "unknown").trim();
        const dir = join(home, ".parax", "projects", slug);
        mkdirSync(dir, {recursive: true});
        const plan = join(home, "selected-plan.md");
        writeFileSync(plan, "# Selected plan\n");
        writeFileSync(
            join(dir, "tasks-plan-eng-review-20260806-000000.jsonl"),
            tasks.map((task) => JSON.stringify(task)).join("\n") + (tasks.length ? "\n" : ""),
        );
        const script = `PLAN_FILE=${JSON.stringify(plan)}\n${aggregateBash()}\nprintf '%s' "$AGG" > "${home}/agg.txt"\necho "$OVERWRITE" > "${home}/ow.txt"\n`;
        const result = spawnSync("bash", ["-c", script], {
            cwd: ROOT,
            encoding: "utf8",
            timeout: 60_000,
            env: {...process.env, HOME: home},
        });
        if (result.status !== 0) {
            throw new Error(`Task aggregation Bash failed: ${result.stderr}`);
        }
        return {
            agg: spawnSync("cat", [join(home, "agg.txt")], {encoding: "utf8"}).stdout ?? "",
            overwrite: (spawnSync("cat", [join(home, "ow.txt")], {encoding: "utf8"}).stdout ?? "")
                .trim(),
        };
    } finally {
        rmSync(home, {recursive: true, force: true});
    }
}

/**
 * 构建匹配当前分支和提交的任务记录
 * @param overrides 任务字段覆盖值
 * @returns 完整任务记录
 */
function task(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    const branchKey = (spawnSync("bun", [
        join(ROOT, "bin", "parax-slug.ts"),
        "branch",
        git("branch", "--show-current") || "unknown",
    ], {cwd: ROOT, encoding: "utf8"}).stdout ?? "").trim();
    return {
        phase: "plan-eng-review",
        plan: "selected-plan.md",
        run_id: "20260806T000000Z-1",
        branch: branchKey,
        commit: git("rev-parse", "HEAD"),
        id: "T1",
        priority: "P2",
        component: "resolvers",
        files: ["a.ts"],
        title: "do a thing",
        source_finding: "found it",
        verify: "bun test",
        ...overrides,
    };
}

describe("task scope aggregation", () => {
    test("counts tasks priorities and unique files from existing fields", () => {
        const {agg} = runAggregate([
            task({id: "T1", priority: "P1", files: ["a.ts", "b.ts"]}),
            task({id: "T2", priority: "P2", files: ["b.ts"]}),
            task({id: "T3", priority: "P2", files: ["c.ts"]}),
            task({id: "T4", priority: "P3", files: ["a.ts"]}),
        ]);
        expect(agg, `Scope summary is wrong:\n${agg}`)
            .toContain("**Scope:** 4 tasks · 1 P1 / 2 P2 / 1 P3 · 3 files touched");
    });

    test("counts a file touched by multiple tasks only once", () => {
        const {agg} = runAggregate([
            task({id: "T1", files: ["same.ts"]}),
            task({id: "T2", files: ["same.ts"]}),
        ]);
        expect(agg, `File count was not deduplicated:\n${agg}`).toContain("· 1 files touched");
    });
});

describe("task aggregation handoff", () => {
    test("marks a real task list for overwrite after adding the summary", () => {
        const {agg, overwrite} = runAggregate([task()]);
        expect(agg.startsWith("**Scope:**"), `Summary is not first: ${agg.slice(0, 40)}`)
            .toBe(true);
        expect(overwrite, "Real task list was not marked for overwrite").toBe("1");
    });

    test("does not overwrite when no task file exists", () => {
        const {agg, overwrite} = runAggregate([]);
        expect(overwrite, `Empty aggregation requested overwrite: ${agg}`).toBe("0");
    });

    test("does not overwrite with a malformed task record", () => {
        const malformed = task();
        delete malformed["id"];
        const {agg, overwrite} = runAggregate([malformed]);
        expect(agg, "Malformed branch was not selected").toContain("MALFORMED");
        expect(overwrite, "Malformed record requested overwrite").toBe("0");
    });

    test("keeps the scope summary before task rows", () => {
        const {agg} = runAggregate([task({id: "T1"}), task({id: "T2", priority: "P1"})]);
        const scope = agg.indexOf("**Scope:**");
        const first = agg.indexOf("- [ ] **T");
        expect(scope, "Scope summary is missing").toBeGreaterThanOrEqual(0);
        expect(first, "Task row is missing").toBeGreaterThan(scope);
    });
});
