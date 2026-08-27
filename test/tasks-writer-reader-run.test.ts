/**
 * @fileoverview 端到端验证任务记录写入和聚合读取使用同一合同
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 提取以指定命令开头的 Bash 代码块
 * @param file 产物相对路径
 * @param startsWith 代码块首行
 * @returns 不含结束围栏的 Bash 正文
 */
function extractBlock(file: string, startsWith: string): string {
    const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
    const start = lines.findIndex((line) => line.startsWith(startsWith));
    if (start < 0) {
        throw new Error(`${file} has no Bash block starting with ${startsWith}`);
    }
    const end = lines.findIndex((line, index) => index > start && line.trim() === "```");
    if (end < 0) {
        throw new Error(`${file} Bash block starting with ${startsWith} has no closing fence`);
    }
    return lines.slice(start, end).join("\n");
}

let home = "";
let repo = UNINITIALIZED_DIR;

/**
 * 在隔离仓库中执行 Bash
 * @param script Bash 正文
 * @returns 标准输出和退出码
 */
function sh(script: string): {out: string; code: number} {
    const child = Bun.spawnSync(["bash", "-c", script], {
        cwd: repo,
        env: {
            ...process.env,
            HOME: home,
            PARAX_ROOT: ROOT,
            PLAN_FILE: join(home, "selected-plan.md"),
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@t",
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        out: new TextDecoder().decode(child.stdout).trim(),
        code: child.exitCode ?? -1,
    };
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-tasks-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-tasks-repo-"));
    writeFileSync(join(home, "selected-plan.md"), "# Selected plan\n");
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], {cwd: repo});
    Bun.spawnSync(["git", "commit", "-q", "--allow-empty", "-m", "seed"], {
        cwd: repo,
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@t",
        },
    });
});

afterEach(() => {
    for (const directory of [home, repo]) {
        rmSync(directory, {recursive: true, force: true});
    }
});

/**
 * 通过生产散文写入一条任务记录
 * @param overrides 任务字段覆盖值
 * @param producer 写入命令所在产物
 * @returns 写入命令结果
 */
function writeOneTask(
    overrides: Record<string, string> = {},
    producer = "skills/plan-eng-review/sections/review-sections.md",
): {out: string; code: number} {
    const values = {
        TASK_ID: "T1",
        PRIORITY: "P1",
        COMPONENT: "api",
        FILES_JSON: '["src/a.ts"]',
        TITLE: "add the thing",
        SOURCE_FINDING: "F1",
        VERIFY: "bun test",
        TASK_COUNT: "1",
        ...overrides,
    };
    const assignments = Object.entries(values)
        .map(([key, value]) => `${key}=${key === "FILES_JSON" ? `'${value}'` : `'${value}'`}`)
        .join("\n");
    const block = extractBlock(producer, ': "${PLAN_FILE:?');
    return sh(`${assignments}\n${block}\n>> "$TASKS_FILE"\necho "___FILE=$TASKS_FILE"`);
}

/**
 * 执行 Autoplan 的任务聚合命令
 * @returns 聚合正文和覆盖开关
 */
function runAggregation(): {agg: string; overwrite: string} {
    const block = extractBlock("skills/autoplan/SKILL.md", "BRANCH_KEY=$(bun");
    const {out} = sh(
        `${block}\necho "___OW=$OVERWRITE"\necho "___AGG<<<"\nprintf %s "$AGG"\necho\necho "___>>>"`,
    );
    return {
        overwrite: /___OW=(\d*)/.exec(out)?.[1] ?? "",
        agg: /___AGG<<<\n([\s\S]*?)\n___>>>/.exec(out)?.[1] ?? "",
    };
}

describe("writer records are readable by the aggregator", () => {
    test("aggregates one record and permits overwrite", () => {
        const written = writeOneTask();
        expect(written.code, `Writer failed:\n${written.out}`).toBe(0);
        const {agg, overwrite} = runAggregation();
        expect(agg, "Aggregator did not recognize the written record")
            .toContain("- [ ] **T1 (P1)** — api — add the thing");
        expect(agg).toContain("Files: src/a.ts");
        expect(agg).toContain("Verify: bun test");
        expect(overwrite).toBe("1");
    });

    test("flows plan-review records through the same reader", () => {
        const written = writeOneTask(
            {TITLE: "task from plan review"},
            "skills/plan-review/sections/review-sections.md",
        );
        expect(written.code, `Plan-review writer failed:\n${written.out}`).toBe(0);
        const {agg, overwrite} = runAggregation();
        expect(agg).toContain("task from plan review");
        expect(agg).toContain("Surfaced by: plan-review");
        expect(overwrite).toBe("1");
    });

    test("writes every field required by the reader", () => {
        writeOneTask();
        const file = readdirSync(join(home, ".parax", "projects"), {recursive: true})
            .map(String)
            .find((path) => path.includes("tasks-"));
        expect(file, "Writer did not create a task file").toBeDefined();
        const directory = join(home, ".parax", "projects");
        const full = readdirSync(directory).flatMap((slug) =>
            readdirSync(join(directory, slug))
                .filter((name) => name.startsWith("tasks-"))
                .map((name) => join(directory, slug, name)));
        const records = readFileSync(full[0]!, "utf8").trim().split("\n")
            .map((line) => JSON.parse(line) as Record<string, unknown>);
        const record = records.find((item) => item.kind === "task");
        expect(record, "Writer did not emit a task record").toBeDefined();
        for (const field of [
            "kind", "source_id", "component", "title", "priority", "files", "verify",
            "source_finding", "phase", "plan", "run_id", "branch", "commit",
        ]) {
            expect(record!, `Writer omitted ${field}`).toHaveProperty(field);
        }
    });

    test("uses the same branch sanitization on both ends", () => {
        const writer = extractBlock(
            "skills/plan-eng-review/sections/review-sections.md",
            ': "${PLAN_FILE:?',
        );
        const reader = extractBlock("skills/autoplan/SKILL.md", "BRANCH_KEY=$(bun");
        expect(writer).toContain("parax-slug.ts branch");
        expect(reader).toContain("parax-slug.ts branch");
    });

    test("uses the current HEAD in the commit field", () => {
        writeOneTask();
        const {agg} = runAggregation();
        expect(agg, "Writer commit is outside the reader window").toContain("T1");
    });
});

describe("reader rejects records with required fields missing", () => {
    for (const field of ["TASK_ID", "COMPONENT", "TITLE", "PRIORITY"]) {
        test(`rejects an empty ${field} and disables overwrite`, () => {
            writeOneTask({[field]: ""});
            const {agg, overwrite} = runAggregation();
            expect(agg, `Reader did not identify empty ${field}`).toContain("MALFORMED");
            expect(overwrite, `Reader allowed overwrite with empty ${field}`).toBe("0");
        });
    }
});

describe("multiple task aggregation", () => {
    test("orders three tasks by priority within one run", () => {
        const block = extractBlock(
            "skills/plan-eng-review/sections/review-sections.md",
            ': "${PLAN_FILE:?',
        );
        const begin = block.indexOf("# PARAX_TASK_RECORD_BEGIN");
        const end = block.indexOf("# PARAX_TASK_RECORD_END");
        expect(begin).toBeGreaterThan(-1);
        expect(end).toBeGreaterThan(begin);
        const head = block.slice(0, begin);
        const body = block.slice(begin + "# PARAX_TASK_RECORD_BEGIN".length, end);
        const tail = block.slice(end + "# PARAX_TASK_RECORD_END".length);
        const script = [
            "TASK_COUNT=3",
            head,
            `TASK_ID=T3 PRIORITY=P3 COMPONENT=api FILES_JSON='["a.ts"]' TITLE=last SOURCE_FINDING=F VERIFY=t`,
            body,
            `TASK_ID=T1 PRIORITY=P1 COMPONENT=api FILES_JSON='["a.ts"]' TITLE=first SOURCE_FINDING=F VERIFY=t`,
            body,
            `TASK_ID=T2 PRIORITY=P2 COMPONENT=api FILES_JSON='["a.ts"]' TITLE=middle SOURCE_FINDING=F VERIFY=t`,
            body,
            tail,
        ].join("\n");
        const written = sh(script);
        expect(written.code, `Writer failed:\n${written.out}`).toBe(0);
        const {agg} = runAggregation();
        expect(agg, "T1 is absent from aggregate").toContain("T1");
        expect(agg, "T2 is absent from aggregate").toContain("T2");
        expect(agg.indexOf("T1")).toBeLessThan(agg.indexOf("T2"));
        expect(agg.indexOf("T2")).toBeLessThan(agg.indexOf("T3"));
    });

    test("keeps only the latest batch across two runs", () => {
        writeOneTask({TASK_ID: "OLD", TITLE: "old task"});
        writeOneTask({TASK_ID: "NEW", TITLE: "new task"});
        const {agg} = runAggregation();
        expect(agg).toContain("new task");
        expect(agg, "Older batch was not superseded").not.toContain("old task");
    });

    test("uses one run_id for tasks emitted by the same run", () => {
        const block = extractBlock(
            "skills/plan-eng-review/sections/review-sections.md",
            ': "${PLAN_FILE:?',
        );
        expect(block).toMatch(/RUN_ID="\$\(date -u \+%Y%m%dT%H%M%SZ\)-\$\$"/);
    });
});
