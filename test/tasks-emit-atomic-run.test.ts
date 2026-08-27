/**
 * @fileoverview 验证任务生成脚本仅在运行完成后原子发布 JSONL
 *
 * Tier: gate · Cost: free · Method: execute generated prose bash with injected process termination.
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
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {genTasksSectionEmit} from "../scripts/resolvers/gen-tasks-section.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const RECORD_BEGIN = "# PARAX_TASK_RECORD_BEGIN";
const RECORD_END = "# PARAX_TASK_RECORD_END";
const PUBLISH = 'mv -- "$TASKS_TMP" "$TASKS_FILE"';

let sandbox = "";
let home = UNINITIALIZED_DIR;
let repo = UNINITIALIZED_DIR;

/**
 * 生成指定评审阶段的任务发布脚本
 * @param phase 评审阶段
 * @returns Bash 脚本
 */
function emissionBash(phase: "plan-review" | "plan-eng-review" = "plan-eng-review"): string {
    const output = genTasksSectionEmit(phase);
    const match = output.match(/```bash\n([\s\S]*?)\n```/);
    if (!match) {
        throw new Error("task emission bash block is missing");
    }
    return match[1]!.replaceAll("${PARAX_ROOT}", ROOT);
}

/**
 * 移除脚本中的任务记录区段
 * @param script Bash 脚本
 * @returns 移除后的脚本
 */
function withoutTaskRecord(script: string): string {
    const from = script.indexOf(RECORD_BEGIN);
    const to = script.indexOf(RECORD_END, from);
    if (from < 0 || to < 0) {
        throw new Error("task record boundaries are missing");
    }
    return `${script.slice(0, from)}${script.slice(to + RECORD_END.length)}`;
}

/**
 * 创建任务发布脚本的隔离环境
 * @param extra 额外环境变量
 * @returns 环境变量
 */
function env(extra: Record<string, string> = {}): Record<string, string> {
    return {
        ...process.env,
        HOME: home,
        PARAX_ROOT: ROOT,
        PLAN_FILE: join(home, "selected-plan.md"),
        TASK_ID: "T1",
        PRIORITY: "P2",
        COMPONENT: "tasks",
        FILES_JSON: '["src/task.ts"]',
        TITLE: "publish the task artifact",
        SOURCE_FINDING: "the run completed",
        VERIFY: "bun test",
        TASK_COUNT: "1",
        ...extra,
    };
}

/**
 * 执行任务发布脚本
 * @param script Bash 脚本
 * @param extra 额外环境变量
 * @returns 进程结果
 */
function run(script: string, extra: Record<string, string> = {}): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync("bash", ["-eu", "-o", "pipefail", "-c", script], {
        cwd: repo,
        encoding: "utf8",
        timeout: 20_000,
        env: env(extra),
    });
    return {status: result.status, stdout: result.stdout, stderr: result.stderr};
}

/**
 * 返回任务产物目录
 * @returns 任务目录
 */
function tasksDir(): string {
    const slug = spawnSync("bun", [join(ROOT, "bin", "parax-slug.ts")], {
        cwd: repo,
        encoding: "utf8",
        env: env(),
    }).stdout.trim();
    return join(home, ".parax", "projects", slug);
}

/**
 * 列出指定阶段已发布的任务文件
 * @param phase 评审阶段
 * @returns 任务文件名
 */
function publishedFiles(phase: "plan-review" | "plan-eng-review" = "plan-eng-review"): string[] {
    const dir = tasksDir();
    return existsSync(dir)
        ? readdirSync(dir).filter((name) => name.startsWith(`tasks-${phase}-`) && name.endsWith(".jsonl"))
        : [];
}

/**
 * 等待指定文件出现
 * @param path 文件路径
 */
async function waitFor(path: string): Promise<void> {
    for (let attempt = 0; attempt < 500; attempt++) {
        if (existsSync(path)) {
            return;
        }
        await Bun.sleep(10);
    }
    throw new Error(`timed out waiting for ${path}`);
}

/**
 * 在发布点前后终止脚本
 * @param script Bash 脚本
 * @param point 注入位置
 * @param after 是否在位置之后终止
 * @returns 退出码
 */
async function killAt(script: string, point: string, after: boolean): Promise<number> {
    const ready = join(sandbox, after ? "after-publish" : "before-publish");
    const pause = `touch "$READY_FILE"\nwhile :; do sleep 1; done`;
    const injected = after
        ? script.replace(point, `${point}\n${pause}`)
        : script.replace(point, `${pause}\n${point}`);
    if (injected === script) {
        throw new Error(`failure-injection point is missing: ${point}`);
    }
    const child = Bun.spawn(["bash", "-eu", "-o", "pipefail", "-c", injected], {
        cwd: repo,
        env: env({READY_FILE: ready}),
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    await waitFor(ready);
    process.kill(child.pid, "SIGKILL");
    return await child.exited;
}

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-tasks-atomic-"));
    home = join(sandbox, "home");
    repo = join(sandbox, "repo");
    mkdirSync(home, {recursive: true});
    mkdirSync(repo, {recursive: true});
    writeFileSync(join(home, "selected-plan.md"), "# Selected plan\n");
    /**
     * 在夹具仓库运行 Git 命令
     * @param args Git 参数
     */
    const git = (...args: string[]) => {
        const result = spawnSync("git", args, {cwd: repo, encoding: "utf8"});
        if (result.status !== 0) {
            throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
        }
    };
    git("init", "-q", "-b", "feature");
    git("config", "user.name", "parax test");
    git("config", "user.email", "test@parax.invalid");
    writeFileSync(join(repo, "README.md"), "fixture\n");
    git("add", "README.md");
    git("commit", "-q", "-m", "fixture");
});

afterEach(() => {
    if (sandbox) {
        rmSync(sandbox, {recursive: true, force: true});
    }
});

describe("task artifact atomic publication", () => {
    test("a completed run publishes one valid task file", () => {
        const result = run(emissionBash());
        expect(result.status, result.stderr).toBe(0);
        const files = publishedFiles();
        expect(files).toHaveLength(1);
        const records = readFileSync(join(tasksDir(), files[0]!), "utf8")
            .trim().split("\n").map((line) => JSON.parse(line));
        expect(records).toHaveLength(2);
        expect(records[0]).toMatchObject({
            kind: "phase-complete",
            phase: "plan-eng-review",
            plan: "selected-plan.md",
            task_count: 1,
        });
        expect(records[1]).toMatchObject({
            kind: "task", phase: "plan-eng-review", plan: "selected-plan.md", source_id: "T1",
        });
    });

    test("a completed plan-review run publishes the same plan-bound schema", () => {
        const result = run(emissionBash("plan-review"));
        expect(result.status, result.stderr).toBe(0);
        const files = publishedFiles("plan-review");
        expect(files).toHaveLength(1);
        const records = readFileSync(join(tasksDir(), files[0]!), "utf8")
            .trim().split("\n").map((line) => JSON.parse(line));
        expect(records[0]).toMatchObject({
            kind: "phase-complete",
            phase: "plan-review",
            plan: "selected-plan.md",
            task_count: 1,
        });
        expect(records[1]).toMatchObject({
            kind: "task", phase: "plan-review", plan: "selected-plan.md", source_id: "T1",
        });
    });

    test("a completed zero-task run publishes phase-complete metadata", () => {
        const result = run(withoutTaskRecord(emissionBash()), {TASK_COUNT: "0"});
        expect(result.status, result.stderr).toBe(0);
        const files = publishedFiles();
        expect(files).toHaveLength(1);
        const record = JSON.parse(readFileSync(join(tasksDir(), files[0]!), "utf8"));
        expect(record).toMatchObject({
            kind: "phase-complete",
            phase: "plan-eng-review",
            plan: "selected-plan.md",
            task_count: 0,
        });
    });

    test("termination before publication leaves no consumable task file", async () => {
        const exitCode = await killAt(emissionBash(), PUBLISH, false);
        expect(exitCode).not.toBe(0);
        expect(publishedFiles()).toEqual([]);
    }, 10_000);

    test("termination after publication leaves the complete task file", async () => {
        const exitCode = await killAt(emissionBash(), PUBLISH, true);
        expect(exitCode).not.toBe(0);
        const files = publishedFiles();
        expect(files).toHaveLength(1);
        const records = readFileSync(join(tasksDir(), files[0]!), "utf8")
            .trim().split("\n").map((line) => JSON.parse(line));
        expect(records).toHaveLength(2);
        expect(records[0]).toMatchObject({
            kind: "phase-complete", plan: "selected-plan.md", task_count: 1,
        });
        expect(records[1]).toMatchObject({
            kind: "task", phase: "plan-eng-review", plan: "selected-plan.md", source_id: "T1",
        });
    }, 10_000);
});
