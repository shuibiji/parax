/**
 * @fileoverview 验证计划选择规则的参数分支和生成脚本的真实读取
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {replacePlanBase} from "../lib/plan-artifact.ts";
import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";

const ROOT = join(import.meta.dir, "..");
const DEFAULT_START = "# PARAX_PLAN_DEFAULT_SELECTION_BEGIN";
const LIST_START = "# PARAX_PLAN_CANDIDATE_LIST_BEGIN";
let directory: string;
let planDirectory: string;
let env: Record<string, string | undefined>;

/**
 * 写入可由正式读取命令解析的计划
 * @param name 规范文件名
 * @param problemStatement 写入计划正文的目标
 */
function plan(name: string, problemStatement = name): string {
    const path = join(planDirectory, name);
    writeFileSync(path, replacePlanBase("", {
        title: "Select the current Plan", reviewerConcerns: null,
        supersedes: null, restorePoint: null, independentReviewEvidence: null,
        sections: {
            problemStatement, motivation: null, constraints: null,
            narrowestWedge: "Select the current Plan.", nonGoals: null, premises: null,
            approachesConsidered: null, recommendedApproach: "Use the strict Plan reader.",
            risksAndDrawbacks: null, dependencies: null, openQuestions: null,
            successCriteria: null, distributionPlan: null, nextSteps: null,
        },
    }));
    return path;
}

/**
 * 让指定轮次的目录枚举失败，并按需先输出计划路径
 * @param failureCall 失败的调用序号
 * @param partialPlan 失败前输出的计划路径
 */
function failFindOnCall(failureCall: number, partialPlan: string): string {
    const binDirectory = join(directory, "bin");
    const counter = join(directory, "find-calls");
    const realFind = Bun.which("find");
    expect(realFind).not.toBeNull();
    mkdirSync(binDirectory);
    env.TEST_FIND_COUNTER = counter;
    env.TEST_FIND_FAILURE_CALL = String(failureCall);
    env.TEST_FIND_PARTIAL_PLAN = partialPlan;
    env.TEST_FIND_REAL = realFind!;
    writeFileSync(join(binDirectory, "find"), `#!/bin/sh
count=0
if [ -f "$TEST_FIND_COUNTER" ]; then
  count=$(cat "$TEST_FIND_COUNTER")
fi
count=$((count + 1))
printf '%s\n' "$count" > "$TEST_FIND_COUNTER"
if [ "$count" -eq "$TEST_FIND_FAILURE_CALL" ]; then
  if [ -n "$TEST_FIND_PARTIAL_PLAN" ]; then
    printf '%s\n' "$TEST_FIND_PARTIAL_PLAN"
  fi
  printf 'find: simulated enumeration failure\n' >&2
  exit 23
fi
exec "$TEST_FIND_REAL" "$@"
`, {mode: 0o755});
    env.PATH = `${binDirectory}:${env.PATH}`;
    return counter;
}

/**
 * 提取以指定文本开头的完整 Bash 块
 * @param start 脚本开头
 * @param mode 找不到计划时采用的模式
 */
function bashBlock(start: string, mode: string): string {
    const block = genPlanSelectionPolicy(mode)
        .match(new RegExp("```bash\\n(" + start + "[\\s\\S]*?)\\n```"))?.[1];
    expect(block).toBeDefined();
    return block!;
}

/**
 * 在夹具中执行生成的 Bash 块
 * @param start 脚本开头
 * @param mode 找不到计划时采用的模式
 */
function run(start = DEFAULT_START, mode = "required") {
    return Bun.spawnSync(["bash", "-c", bashBlock(start, mode)], {
        cwd: directory, env, stdout: "pipe", stderr: "pipe", timeout: 10_000,
    });
}

describe("Plan selection generator", () => {
    test.each([undefined, "", "invalid", "constructor", "__proto__"])("rejects mode %s", (mode) => {
        expect(() => genPlanSelectionPolicy(mode)).toThrow("unknown plan selection mode");
    });

    test("explicit writeback lists candidates without selecting a default", () => {
        const output = genPlanSelectionPolicy("explicit");
        expect(output).toContain("# PARAX_PLAN_CANDIDATE_LIST_BEGIN");
        expect(output).not.toContain("PARAX_PLAN_DEFAULT_SELECTION");
        expect(output).toContain("Never use a carried path without authorization");
    });

    test("all six default modes use the same default selection script", () => {
        const modes = ["required", "plan-review", "plan-design-review", "choose", "standalone", "skip"];
        expect(new Set(modes.map((mode) => bashBlock(DEFAULT_START, mode))).size).toBe(1);
    });
});

describe("Generated Plan selection scripts", () => {
    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), "plan-selection-"));
        env = {...process.env, HOME: join(directory, "home"), TMPDIR: join(directory, "tmp"),
            PARAX_STATE_ROOT: join(directory, "state"), PARAX_ROOT: join(directory, "runtime with spaces"), _BRANCH: "main"};
        symlinkSync(ROOT, env.PARAX_ROOT!, "dir");
        mkdirSync(env.HOME!, {recursive: true});
        mkdirSync(env.TMPDIR!, {recursive: true});
        const result = Bun.spawnSync(["git", "init", "-q", "-b", "main"], {
            cwd: directory, env, stdout: "pipe", stderr: "pipe",
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        // 用代号工具在这个仓库里算出的代号，和 Plan 工具找项目目录的方式一致
        env.SLUG = Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-slug.ts")], {
            cwd: directory, env, stdout: "pipe", stderr: "pipe",
        }).stdout.toString().trim();
        planDirectory = join(env.PARAX_STATE_ROOT!, "projects", env.SLUG!);
        mkdirSync(planDirectory, {recursive: true});
    });

    afterEach(() => {
        rmSync(directory, {recursive: true, force: true});
    });

    test.each([
        ["current branch without output", DEFAULT_START, 1, "main", false],
        ["current branch with partial output", DEFAULT_START, 1, "main", true],
        ["project fallback without output", DEFAULT_START, 2, "topic", false],
        ["project fallback with partial output", DEFAULT_START, 2, "topic", true],
        ["candidate listing without output", LIST_START, 1, "topic", false],
        ["candidate listing with partial output", LIST_START, 1, "topic", true],
    ] as const)("propagates discovery failure for %s", (_, marker, failureCall, branch, partial) => {
        const partialPlan = plan(`tester--${branch}-plan-20261004-100000.md`);
        const counter = failFindOnCall(failureCall, partial ? partialPlan : "");
        const result = run(marker);
        expect(readFileSync(counter, "utf8").trim()).toBe(String(failureCall));
        expect(result.exitCode).toBe(23);
        expect(result.stderr.toString()).toContain("find: simulated enumeration failure");
        expect(result.stdout.toString()).toBe("");
    });

    test("falls back to the most recently modified project Plan when the branch has none", () => {
        const selected = plan("a-user--topic-a-plan-20261001-100000.md");
        const older = plan("z-user--topic-b-plan-20261004-100000.md");
        utimesSync(selected, new Date("2026-10-05"), new Date("2026-10-05"));
        utimesSync(older, new Date("2026-10-01"), new Date("2026-10-01"));
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const lines = result.stdout.toString().trim().split("\n");
        expect(lines[0]).toBe(`PLAN_SELECTED=${selected}`);
        expect(JSON.parse(lines[1]!).planPath).toBe(selected);
    });

    test("prefers the current branch even when another branch has a more recently modified Plan", () => {
        const selected = plan("tester--main-plan-20261001-100000.md");
        const other = plan("tester--topic-main-plan-20261004-100000.md");
        utimesSync(selected, new Date("2026-10-01"), new Date("2026-10-01"));
        utimesSync(other, new Date("2026-10-05"), new Date("2026-10-05"));
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().split("\n")[0]).toBe(`PLAN_SELECTED=${selected}`);
    });

    test("prefers the head Plan over a newer topic Plan on a detached HEAD", () => {
        delete env._BRANCH;
        // 让夹具的 HEAD 直接指向仓库已有的提交
        execFileSync("git", ["fetch", "-q", "--depth=1", ROOT, "HEAD"], {cwd: directory, env});
        execFileSync("git", ["update-ref", "--no-deref", "HEAD", "FETCH_HEAD"], {cwd: directory, env});
        const selected = plan("tester--head-plan-20261001-100000.md");
        const other = plan("tester--topic-plan-20261004-100000.md");
        utimesSync(selected, 1, 1);
        utimesSync(other, 2, 2);
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().split("\n")[0]).toBe(`PLAN_SELECTED=${selected}`);
    });

    test("reports a query error when the project directory is a regular file", () => {
        rmSync(planDirectory, {recursive: true});
        writeFileSync(planDirectory, "regular file");
        for (const marker of [DEFAULT_START, LIST_START]) {
            const result = run(marker);
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr.toString()).toContain(planDirectory);
            expect(result.stdout.toString()).toBe("");
        }
    });

    test("stops on a malformed selected project Plan", () => {
        const valid = plan("tester--topic-a-plan-20261001-100000.md");
        const malformed = join(planDirectory, "tester--topic-b-plan-20261004-100000.md");
        writeFileSync(malformed, "invalid");
        utimesSync(valid, new Date("2026-10-01"), new Date("2026-10-01"));
        utimesSync(malformed, new Date("2026-10-05"), new Date("2026-10-05"));
        const result = run();
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout.toString()).not.toContain("PLAN_SELECTED=");
        expect(result.stderr.toString().length).toBeGreaterThan(0);
    });

    test("does not replace a malformed branch Plan with another branch", () => {
        writeFileSync(join(planDirectory, "tester--main-plan-20261001-100000.md"), "invalid");
        plan("tester--topic-plan-20261004-100000.md");
        const result = run();
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout.toString()).not.toContain("PLAN_SELECTED=");
    });

    test("selects the most recently modified Plan across authors even when its filename time is older", () => {
        const selected = plan("a-user--main-plan-20261001-100000.md");
        const laterName = plan("z-user--main-plan-20261004-100000.md");
        utimesSync(selected, new Date("2026-10-05"), new Date("2026-10-05"));
        utimesSync(laterName, new Date("2026-10-01"), new Date("2026-10-01"));
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const lines = result.stdout.toString().trim().split("\n");
        expect(lines[0]).toBe(`PLAN_SELECTED=${selected}`);
        expect(JSON.parse(lines[1]!).planPath).toBe(selected);
    });

    test.each(["main", "topic-main"])("matches the whole branch segment for %s", (branch) => {
        env._BRANCH = branch;
        const selected = plan(`test-user--${branch}-plan-20261004-100000.md`);
        plan(`other-user--topic-${branch}-plan-20261004-120000.md`);
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().split("\n")[0]).toBe(`PLAN_SELECTED=${selected}`);
    });

    test("does not treat a longer branch that starts with the current branch as the current branch", () => {
        const selected = plan("alice--main-plan-20261001-100000.md");
        const longer = plan("alice--main-plan-editor-plan-20261024-100000.md");
        utimesSync(selected, new Date("2026-10-01"), new Date("2026-10-01"));
        utimesSync(longer, new Date("2026-10-24"), new Date("2026-10-24"));
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().split("\n")[0]).toBe(`PLAN_SELECTED=${selected}`);
    });

    test.each([DEFAULT_START, LIST_START])("%s returns NO_PLAN for a missing Plan directory or only non-canonical files", (marker) => {
        writeFileSync(join(planDirectory, "tester--main-plan-draft.md"), "draft");
        const onlyOthers = run(marker);
        expect(onlyOthers.exitCode, onlyOthers.stderr.toString()).toBe(0);
        expect(onlyOthers.stdout.toString()).toBe("NO_PLAN\n");
        rmSync(planDirectory, {recursive: true, force: true});
        const missing = run(marker);
        expect(missing.exitCode, missing.stderr.toString()).toBe(0);
        expect(missing.stdout.toString()).toBe("NO_PLAN\n");
    });

    test("does not infer a branch from an ambiguous filename", () => {
        plan("tester-topic-main-plan-20261004-120000.md");
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("NO_PLAN\n");
    });

    test("keeps copies and engineering checklists out of every candidate scan", () => {
        const selected = plan("A.B_c-d--test-plan-20261004-100000.md");
        const copy = plan("Copy of A.B_c-d--test-plan-20261004-100000.md");
        utimesSync(selected, 1, 1);
        utimesSync(copy, 2, 2);
        writeFileSync(join(planDirectory, "tester-main-eng-review-test-plan-20261005-100000.md"), "# Test Plan\n");
        writeFileSync(join(planDirectory, "tester--main--extra-plan-20261006-100000.md"), "invalid filename");
        for (const marker of [DEFAULT_START, LIST_START]) {
            const result = run(marker);
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(result.stdout.toString()).toContain(selected);
            expect(result.stdout.toString()).not.toContain(copy);
            expect(result.stdout.toString()).not.toContain("eng-review-test-plan");
            expect(result.stdout.toString()).not.toContain("main--extra");
        }
        env._BRANCH = "test";
        expect(run().stdout.toString()).toContain(`PLAN_SELECTED=${selected}`);
    });

    test("breaks equal modification times by the later full path", () => {
        const earlierPath = plan("a--main-plan-20261004-120000.md");
        const selected = plan("z--main-plan-20261004-100000.md");
        utimesSync(earlierPath, new Date("2026-10-05"), new Date("2026-10-05"));
        utimesSync(selected, new Date("2026-10-05"), new Date("2026-10-05"));
        const result = run();
        expect(result.exitCode).toBe(0);
        expect(result.stdout.toString().split("\n")[0]).toBe(`PLAN_SELECTED=${selected}`);
    });

    test("propagates a malformed selected Plan without falling back", () => {
        const valid = plan("tester--main-plan-20261001-100000.md");
        const malformed = join(planDirectory, "tester--main-plan-20261004-100000.md");
        writeFileSync(malformed, "invalid");
        utimesSync(valid, new Date("2026-10-01"), new Date("2026-10-01"));
        utimesSync(malformed, new Date("2026-10-05"), new Date("2026-10-05"));
        const result = run();
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout.toString()).not.toContain("PLAN_SELECTED=");
        expect(result.stderr.toString()).toContain("INVALID_PLAN_ARTIFACT");
        expect(result.stderr.toString()).toContain(malformed);
    });

    test("lists each candidate with only its path and parsed Problem Statement", () => {
        const olderGoal = "Support offline export.";
        const newerGoal = "Reduce startup time.";
        const older = plan("z--main-plan-20261001-100000.md", olderGoal);
        const newer = plan("a--topic-plan-20261004-100000.md", newerGoal);
        const result = run(LIST_START);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const lines = result.stdout.toString().trim().split("\n");
        const candidates = lines.filter((line) => line.startsWith("PLAN_CANDIDATE="))
            .map((line) => line.slice("PLAN_CANDIDATE=".length));
        expect([...candidates].sort()).toEqual([newer, older].sort());
        expect(lines.filter((line) => line.startsWith("{")).map((line) => JSON.parse(line)))
            .toEqual(candidates.map((planPath) => ({
                planPath, planBase: {sections: {problemStatement: planPath === older ? olderGoal : newerGoal}},
            })));
    });

    test("lists readable candidates before and after a malformed Plan", () => {
        const newer = plan("tester--main-plan-20261004-100000.md", "Support offline export.");
        const malformed = join(planDirectory, "tester--main-plan-20261002-100000.md");
        const older = plan("tester--main-plan-20261001-100000.md", "Reduce startup time.");
        writeFileSync(malformed, "invalid");
        const result = run(LIST_START);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const output = result.stdout.toString();
        expect(output).toContain(`PLAN_CANDIDATE=${newer}`);
        expect(output).toContain(`PLAN_CANDIDATE=${older}`);
        expect(output).not.toContain(malformed);
        expect(output).not.toContain("NO_PLAN");
        expect(result.stderr.toString()).toContain("INVALID_PLAN_ARTIFACT");
        expect(result.stderr.toString()).toContain(malformed);
    });

    test.each(["missing", "malformed"])("reports a %s exact Plan without selecting another Plan", (condition) => {
        plan("tester--main-plan-20261004-100000.md");
        env.PLAN_FILE = join(planDirectory, "tester--main-plan-20261001-100000.md");
        if (condition === "malformed") {
            writeFileSync(env.PLAN_FILE, "invalid");
        }
        const result = run("PLAN_SNAPSHOT=", "skip");
        expect(result.exitCode).toBe(2);
        expect(result.stdout.toString()).toBe("");
        expect(result.stderr.toString()).toContain(condition === "missing" ? "UNREADABLE_PLAN" : "INVALID_PLAN_ARTIFACT");
        expect(result.stderr.toString()).toContain(`Plan read failed: ${env.PLAN_FILE}`);
    });

    test("returns a read error when every candidate is malformed", () => {
        const older = join(planDirectory, "tester--main-plan-20261001-100000.md");
        const newer = join(planDirectory, "tester--main-plan-20261004-100000.md");
        writeFileSync(older, "invalid");
        writeFileSync(newer, "# Plan\n\n## Unknown\n\nBroken.\n");
        const result = run(LIST_START);
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout.toString()).toBe("");
        const diagnostic = result.stderr.toString();
        expect(diagnostic).toContain("INVALID_PLAN_ARTIFACT");
        expect(diagnostic).toContain(older);
        expect(diagnostic).toContain(newer);
    });
});
