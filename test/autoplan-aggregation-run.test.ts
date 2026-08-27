/**
 * @fileoverview 验证 Autoplan 任务汇总脚本的数据筛选和覆写保护
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const PLAN_BASE = "selected-plan.md";

/**
 * 从 Autoplan 产物提取任务汇总脚本
 * @returns 任务汇总脚本
 */
function extractAggregationBash(): string {
    const lines = readFileSync(join(ROOT, "skills/autoplan/SKILL.md"), "utf8").split("\n");
    const start = lines.findIndex((line) => line.startsWith("BRANCH_KEY=$(bun"));
    if (start < 0) {
        throw new Error("autoplan/SKILL.md does not contain the task aggregation Bash block");
    }
    const end = lines.findIndex((line, index) => index > start && line.trim() === "```");
    if (end < 0) {
        throw new Error("The task aggregation Bash block has no closing fence");
    }
    return lines.slice(start, end).join("\n");
}

// 输出脚本内部计算结果的观测命令
const OBSERVE = '\necho "___OVERWRITE=$OVERWRITE"\necho "___AGG<<<"\nprintf %s "$AGG"\necho\necho "___>>>"\n';

let home = "";
let repo = UNINITIALIZED_DIR;
let slug = "";
let branchKey = "";
let head = "";

/**
 * 在指定目录运行命令并返回标准输出
 * @param args 命令及其参数
 * @param cwd 命令工作目录
 * @returns 去除首尾空白的标准输出
 */
function sh(args: string[], cwd: string): string {
    const result = Bun.spawnSync(args, {
        cwd,
        env: {
            ...process.env,
            HOME: home,
            PARAX_ROOT: ROOT,
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@t",
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    return new TextDecoder().decode(result.stdout).trim();
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-agg-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-agg-repo-"));
    sh(["git", "init", "-q"], repo);
    for (let index = 1; index <= 7; index++) {
        sh(["git", "commit", "-q", "--allow-empty", "-m", `c${index}`], repo);
    }
    head = sh(["git", "rev-parse", "HEAD"], repo);
    slug = sh(["bun", join(ROOT, "bin/parax-slug.ts")], repo);
    branchKey = sh([
        "bun",
        join(ROOT, "bin/parax-slug.ts"),
        "branch",
        sh(["git", "branch", "--show-current"], repo),
    ], repo);
    mkdirSync(join(home, ".parax", "projects", slug), {recursive: true});
    writeFileSync(join(home, PLAN_BASE), "# Selected plan\n");
});

afterEach(() => {
    for (const directory of [home, repo]) {
        rmSync(directory, {recursive: true, force: true});
    }
});

/**
 * 写入一份任务记录文件
 * @param name 任务文件名称后缀
 * @param lines JSONL 行
 */
function writeTasks(name: string, lines: string[]): void {
    writeFileSync(
        join(home, ".parax", "projects", slug, `tasks-${name}.jsonl`),
        `${lines.join("\n")}\n`,
    );
}

/**
 * 构造一条已完成评审运行的任务记录
 * @param overrides 字段覆盖值
 * @returns JSONL 任务记录
 */
function rec(overrides: Record<string, unknown> = {}): string {
    return JSON.stringify({
        kind: "task",
        branch: branchKey,
        commit: head,
        plan: PLAN_BASE,
        phase: "eng",
        run_id: 1,
        source_id: "T1",
        component: "api",
        title: "do it",
        priority: "P1",
        files: ["a.ts"],
        verify: "bun test",
        source_finding: "F1",
        ...overrides,
    });
}

/**
 * 为任务涉及的每个阶段和运行补充完成记录
 * @param records 任务记录
 * @returns 完成记录与任务记录
 */
function completed(...records: string[]): string[] {
    const groups = new Map<string, {record: Record<string, unknown>; taskCount: number}>();
    for (const line of records) {
        const record = JSON.parse(line) as Record<string, unknown>;
        const key = JSON.stringify([
            record.plan,
            record.branch,
            record.commit,
            record.phase,
            record.run_id,
        ]);
        const group = groups.get(key) ?? {record, taskCount: 0};
        group.taskCount++;
        groups.set(key, group);
    }
    const metadata = [...groups.values()].map(({record, taskCount}) => JSON.stringify({
        kind: "phase-complete",
        branch: record.branch,
        commit: record.commit,
        plan: record.plan,
        phase: record.phase,
        run_id: record.run_id,
        task_count: taskCount,
    }));
    return [...metadata, ...records];
}

/**
 * 运行汇总脚本并读取 AGG 和 OVERWRITE
 * @param options 可选运行环境
 * @returns 脚本计算结果
 */
function runBlock(options: {hideJq?: boolean} = {}): {agg: string; overwrite: string} {
    const env: Record<string, string> = {
        ...process.env as Record<string, string>,
        HOME: home,
        PARAX_ROOT: ROOT,
        PLAN_FILE: join(home, PLAN_BASE),
    };
    if (options.hideJq === true) {
        // 使用不含 jq 的独立 PATH，同时保留脚本需要的其他命令
        const shim = mkdtempSync(join(tmpdir(), "parax-agg-nojq-"));
        const commands = [
            "bun", "git", "tr", "sed", "find", "sort", "head", "cat",
            "printf", "env", "dirname", "basename", "uname",
        ];
        for (const command of commands) {
            const which = Bun.spawnSync(
                ["bash", "-c", `command -v ${command} || true`],
                {stdout: "pipe"},
            );
            const real = new TextDecoder().decode(which.stdout).trim();
            if (real !== "") {
                Bun.spawnSync(["ln", "-sf", real, join(shim, command)]);
            }
        }
        env["PATH"] = shim;
    }
    // 用绝对路径启动 Bash，让 PATH 只影响被测脚本的依赖探测
    const bashPath = new TextDecoder()
        .decode(Bun.spawnSync(["bash", "-c", "command -v bash"], {stdout: "pipe"}).stdout)
        .trim() || "/bin/bash";
    const result = Bun.spawnSync(
        [bashPath, "-c", extractAggregationBash() + OBSERVE],
        {cwd: repo, env, stdout: "pipe", stderr: "pipe"},
    );
    const output = new TextDecoder().decode(result.stdout);
    const overwrite = /___OVERWRITE=(\d*)/.exec(output)?.[1] ?? "";
    const agg = /___AGG<<<\n([\s\S]*?)\n___>>>/.exec(output)?.[1] ?? "";
    return {agg, overwrite};
}

describe("valid records from the current branch and commit window", () => {
    test("emits a task row and allows replacement", () => {
        writeTasks("eng", completed(rec()));
        const {agg, overwrite} = runBlock();
        expect(agg).toContain("- [ ] **T1 (P1)** — api — do it");
        expect(agg).toContain("Files: a.ts");
        expect(agg).toContain("Verify: bun test");
        expect(overwrite).toBe("1");
    });

    test("sorts P1 before P2", () => {
        writeTasks("eng", completed(
            rec({source_id: "T2", priority: "P2", title: "later"}),
            rec({source_id: "T1", priority: "P1", title: "first"}),
        ));
        const {agg} = runBlock();
        expect(agg.indexOf("first")).toBeLessThan(agg.indexOf("later"));
    });
});

describe("invalid records do not discard valid records", () => {
    test("drops non-JSON lines while retaining valid records", () => {
        writeTasks("eng", ["not JSON", ...completed(rec()), "{ partial object"]);
        const {agg, overwrite} = runBlock();
        expect(agg, "Invalid lines removed the valid task block")
            .toContain("- [ ] **T1 (P1)**");
        expect(overwrite).toBe("1");
    });

    test("drops JSON scalar values", () => {
        writeTasks("eng", ['"just a string"', "42", "null", ...completed(rec())]);
        expect(runBlock().agg).toContain("- [ ] **T1 (P1)**");
    });

    test("reports corruption when every line is unreadable", () => {
        writeTasks("eng", ["bad line one", "{ partial", "not JSON either"]);
        const {agg, overwrite} = runBlock();
        expect(agg, "A fully corrupt file was reported as having no tasks").toMatch(/CORRUPT/i);
        expect(agg, "The corrupt-line count is missing").toMatch(/\b3\b/);
        expect(overwrite, "A fully corrupt file allowed replacement").toBe("0");
    });

    test("accepts a string-valued files field", () => {
        writeTasks("eng", completed(rec({files: "single.ts"})));
        expect(runBlock().agg).toContain("Files: single.ts");
    });

    test("normalizes title line breaks inside one Markdown row", () => {
        writeTasks("eng", completed(rec({title: "line1\nline2"})));
        const {agg} = runBlock();
        expect(agg).toContain("line1 line2");
        expect(agg.split("\n").filter((line) => line.startsWith("- [ ]")).length).toBe(1);
    });
});

describe("branch and commit-window filtering", () => {
    test("filters records from another branch", () => {
        writeTasks("eng", completed(rec({branch: "some-other-branch", title: "foreign task"})));
        const {agg, overwrite} = runBlock();
        expect(agg, "A foreign-branch task was included").not.toContain("foreign task");
        expect(agg).toContain("_No tasks emitted");
        expect(overwrite, "Replacement was allowed without matching tasks").toBe("0");
    });

    test("filters records outside the five-commit window", () => {
        const old = sh(["git", "rev-parse", "HEAD~6"], repo);
        writeTasks("eng", completed(rec({commit: old, title: "stale task"})));
        const {agg, overwrite} = runBlock();
        expect(agg, "A stale task was included").not.toContain("stale task");
        expect(overwrite).toBe("0");
    });

    test("includes the HEAD~4 boundary commit", () => {
        const edge = sh(["git", "rev-parse", "HEAD~4"], repo);
        writeTasks("eng", completed(rec({commit: edge, title: "edge task"})));
        expect(runBlock().agg).toContain("edge task");
    });
});

describe("reruns replace older phase runs", () => {
    test("keeps only the greatest run_id from one phase", () => {
        writeTasks("eng", [
            ...completed(rec({run_id: 1, source_id: "OLD", title: "old task"})),
            ...completed(rec({run_id: 2, source_id: "NEW", title: "new task"})),
        ]);
        const {agg} = runBlock();
        expect(agg).toContain("new task");
        expect(agg, "An older phase run was retained").not.toContain("old task");
    });

    test("selects the latest run independently for each phase", () => {
        writeTasks("eng", [
            ...completed(rec({
                phase: "eng",
                run_id: 3,
                source_id: "ENG3",
                title: "latest engineering task",
            })),
            ...completed(rec({
                phase: "eng",
                run_id: 1,
                source_id: "ENG1",
                title: "old engineering task",
            })),
        ]);
        writeTasks("premise", completed(
            rec({phase: "premise", run_id: 1, source_id: "PREMISE1", title: "premise task"}),
        ));
        const {agg} = runBlock();
        expect(agg).toContain("latest engineering task");
        expect(agg).toContain("premise task");
        expect(agg).not.toContain("old engineering task");
    });
});

describe("missing fields report MALFORMED and prevent replacement", () => {
    for (const field of ["source_id", "component", "title", "priority"]) {
        test(`missing ${field} prevents replacement`, () => {
            writeTasks("eng", completed(rec({[field]: ""})));
            const {agg, overwrite} = runBlock();
            expect(agg, `Missing ${field} was not detected`).toContain("MALFORMED");
            expect(agg).toContain("refusing to overwrite");
            expect(overwrite, `Missing ${field} allowed replacement`).toBe("0");
        });
    }

    test("a whitespace-only field is missing", () => {
        writeTasks("eng", completed(rec({title: "   \t "})));
        expect(runBlock().agg).toContain("MALFORMED");
    });

    test("one malformed record prevents replacement of the entire block", () => {
        writeTasks("eng", completed(
            rec({source_id: "GOOD", title: "good task"}),
            rec({source_id: "", title: "malformed task"}),
        ));
        const {agg, overwrite} = runBlock();
        expect(agg).toContain("MALFORMED");
        expect(overwrite).toBe("0");
    });
});

describe("degraded output preserves existing task content", () => {
    test("no task files emits an explanation without replacement", () => {
        const {agg, overwrite} = runBlock();
        expect(agg).toContain("_No tasks emitted from any review phase._");
        expect(overwrite).toBe("0");
    });

    test("no matching records prevents replacement", () => {
        writeTasks("eng", completed(rec({branch: "nope"})));
        expect(runBlock().overwrite).toBe("0");
    });

    test("an underscore-prefixed explanation prevents replacement", () => {
        writeTasks("eng", ["all lines are invalid", "not JSON either"]);
        const {agg, overwrite} = runBlock();
        expect(agg.startsWith("_") || agg.includes("_No tasks")).toBe(true);
        expect(overwrite).toBe("0");
    });
});

describe("the block recomputes its repository identifiers", () => {
    test("recomputes SLUG instead of relying on preamble state", () => {
        const block = extractAggregationBash();
        expect(block).toMatch(/SLUG=\$\(bun \$\{PARAX_ROOT\}\/bin\/parax-slug\.ts/);
        expect(block).toMatch(/shell state does not persist across Bash calls/);
    });

    test("recomputes BRANCH_KEY", () => {
        expect(extractAggregationBash())
            .toMatch(/BRANCH_KEY=\$\(bun .*parax-slug\.ts branch/);
    });

    describe("missing jq degrades without replacement", () => {
        test("reports installation guidance and prevents replacement", () => {
            writeTasks("eng", completed(rec()));
            const {agg, overwrite} = runBlock({hideJq: true});
            expect(agg, "Missing jq did not produce guidance").toContain("jq not installed");
            expect(agg).toContain("Skipping");
            expect(overwrite, "Missing jq allowed replacement").toBe("0");
        });
    });
});
