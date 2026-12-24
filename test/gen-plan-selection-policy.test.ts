/**
 * @fileoverview 验证计划选择规则的参数分支和生成脚本的真实读取
 */
import {projectRows, seedPlan} from "./helpers/artifact-handoff.ts";
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, delimiter, join} from "node:path";
import {PLAN_FILE_PATTERN, replacePlanBase} from "../lib/artifacts/plan-artifact.ts";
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
    if (!PLAN_FILE_PATTERN.test(name)) {
        const path = join(planDirectory, name);
        writeFileSync(path, "# Plan: Ignored copy\n");
        return path;
    }
    const branch = name.split("--")[1]!.split(/-plan-\d{8}/)[0]!;
    return seedPlan(planDirectory, name, replacePlanBase("", {
        title: "Select the current Plan", reviewerConcerns: null,
        supersedes: null, restorePoint: null, independentReviewEvidence: null,
        sections: {
            problemStatement, motivation: null, constraints: null,
            narrowestWedge: "Select the current Plan.", nonGoals: null, premises: null,
            approachesConsidered: null, recommendedApproach: "Use the strict Plan reader.",
            risksAndDrawbacks: null, dependencies: null, openQuestions: null,
            successCriteria: null, distributionPlan: null, nextSteps: null,
        },
    }), branch === "head" ? "HEAD" : branch);
}

/**
 * 设置夹具方案的最近修改时间
 * @param ref 方案引用
 * @param time 修改时间
 */
function modified(ref: string, time: Date | number) {
    projectRows(planDirectory, "UPDATE parax_plans SET updated_at = ? WHERE plan_key = ?", new Date(time).toISOString(), basename(ref));
}

/**
 * 在当前项目中构造无效方案标题
 * @param key 方案编号
 */
function damaged(key: string) {
    const ref = plan(key);
    projectRows(planDirectory, "UPDATE parax_plans SET title = '' WHERE plan_key = ?", key);
    return ref;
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
        delete env.PARAX_PROJECT_SLUG;
        symlinkSync(ROOT, env.PARAX_ROOT!, process.platform === "win32" ? "junction" : "dir");
        mkdirSync(env.HOME!, {recursive: true});
        mkdirSync(env.TMPDIR!, {recursive: true});
        const result = Bun.spawnSync(["git", "init", "-q", "-b", "main"], {
            cwd: directory, env, stdout: "pipe", stderr: "pipe",
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        // 用代号工具在这个仓库里算出的代号，和 Plan 工具找项目目录的方式一致
        const slug = Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-slug.ts")], {
            cwd: directory, env, stdout: "pipe", stderr: "pipe",
        });
        expect(slug.exitCode, slug.stderr.toString()).toBe(0);
        env.SLUG = slug.stdout.toString().trim();
        planDirectory = join(env.PARAX_STATE_ROOT!, "projects", env.SLUG!);
        mkdirSync(planDirectory, {recursive: true});
    });

    afterEach(() => {
        rmSync(directory, {recursive: true, force: true});
    });

    test.each([DEFAULT_START, LIST_START])("propagates query failure without partial output for %s", (marker) => {
        const bin = join(directory, "bin");
        mkdirSync(bin);
        writeFileSync(join(bin, "bun"), "#!/bin/sh\necho partial\necho query-error >&2\nexit 23\n", {mode: 0o755});
        env.PATH = `${bin}${delimiter}${env.PATH}`;
        const result = run(marker);
        expect(result.exitCode).toBe(23);
        expect(result.stderr.toString()).toContain("query-error");
        expect(result.stdout.toString()).toBe("");
    });

    test("falls back to the most recently modified project Plan when the branch has none", () => {
        const selected = plan("a-user--topic-a-plan-20261001-100000.md");
        const older = plan("z-user--topic-b-plan-20261004-100000.md");
        modified(selected, new Date("2026-10-05"));
        modified(older, new Date("2026-10-01"));
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const lines = result.stdout.toString().trim().split("\n");
        expect(lines[0]).toBe(`PLAN_SELECTED=${selected}`);
        expect(JSON.parse(lines[1]!).planPath).toBe(selected);
    });

    test("prefers the current branch even when another branch has a more recently modified Plan", () => {
        const selected = plan("tester--main-plan-20261001-100000.md");
        const other = plan("tester--topic-main-plan-20261004-100000.md");
        modified(selected, new Date("2026-10-01"));
        modified(other, new Date("2026-10-05"));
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
        modified(selected, 1);
        modified(other, 2);
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().split("\n")[0]).toBe(`PLAN_SELECTED=${selected}`);
    });

    test("reports a query error when the state root is a regular file", () => {
        plan("tester--main-plan-20261004-100000.md");
        const state = env.PARAX_STATE_ROOT!;
        rmSync(state, {recursive: true});
        writeFileSync(state, "regular file");
        for (const marker of [DEFAULT_START, LIST_START]) {
            const result = run(marker);
            expect(result.exitCode).toBe(2);
            expect(result.stderr.toString()).toContain("ENOTDIR");
            expect(result.stderr.toString()).toContain(join(state, "parax.db"));
            expect(result.stdout.toString()).toBe("");
        }
    });

    test("stops on a malformed selected project Plan", () => {
        const valid = plan("tester--topic-a-plan-20261001-100000.md");
        const malformed = damaged("tester--topic-b-plan-20261004-100000.md");
        modified(valid, new Date("2026-10-01"));
        modified(malformed, new Date("2026-10-05"));
        const result = run();
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout.toString()).not.toContain("PLAN_SELECTED=");
        expect(result.stderr.toString().length).toBeGreaterThan(0);
    });

    test("does not replace a malformed branch Plan with another branch", () => {
        damaged("tester--main-plan-20261001-100000.md");
        plan("tester--topic-plan-20261004-100000.md");
        const result = run();
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout.toString()).not.toContain("PLAN_SELECTED=");
    });

    test("selects the most recently modified Plan across authors even when its filename time is older", () => {
        const selected = plan("a-user--main-plan-20261001-100000.md");
        const laterName = plan("z-user--main-plan-20261004-100000.md");
        modified(selected, new Date("2026-10-05"));
        modified(laterName, new Date("2026-10-01"));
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
        modified(selected, new Date("2026-10-01"));
        modified(longer, new Date("2026-10-24"));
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
        modified(selected, 1);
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
        modified(earlierPath, new Date("2026-10-05"));
        modified(selected, new Date("2026-10-05"));
        const result = run();
        expect(result.exitCode).toBe(0);
        expect(result.stdout.toString().split("\n")[0]).toBe(`PLAN_SELECTED=${selected}`);
    });

    test("propagates a malformed selected Plan without falling back", () => {
        const valid = plan("tester--main-plan-20261001-100000.md");
        const malformed = damaged("tester--main-plan-20261004-100000.md");
        modified(valid, new Date("2026-10-01"));
        modified(malformed, new Date("2026-10-05"));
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
                planPath, planBase: {title: "Select the current Plan", sections: {problemStatement: planPath === older ? olderGoal : newerGoal}},
            })));
    });

    test("lists readable candidates before and after a malformed Plan", () => {
        const newer = plan("tester--main-plan-20261004-100000.md", "Support offline export.");
        const malformed = damaged("tester--main-plan-20261002-100000.md");
        const older = plan("tester--main-plan-20261001-100000.md", "Reduce startup time.");
        const result = run(LIST_START);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const output = result.stdout.toString();
        expect(output).toContain(`PLAN_CANDIDATE=${newer}`);
        expect(output).toContain(`PLAN_CANDIDATE=${older}`);
        expect(output).toContain(`PLAN_CANDIDATE=${malformed}`);
        expect(output).not.toContain("NO_PLAN");
        expect(result.stderr.toString()).toBe("");
    });

    test.each(["missing", "malformed"])("reports a %s exact Plan without selecting another Plan", (condition) => {
        plan("tester--main-plan-20261004-100000.md");
        env.PLAN_FILE = `parax-plan://${env.SLUG}/tester--main-plan-20261001-100000.md`;
        if (condition === "malformed") {
            damaged(basename(env.PLAN_FILE));
        }
        const result = run("PLAN_SNAPSHOT=", "skip");
        expect(result.exitCode).toBe(2);
        expect(result.stdout.toString()).toBe("");
        expect(result.stderr.toString()).toContain(condition === "missing" ? "UNREADABLE_PLAN" : "INVALID_PLAN_ARTIFACT");
        expect(result.stderr.toString()).toContain(`Plan read failed: ${env.PLAN_FILE}`);
    });

    test("lists summaries but rejects a selected malformed body", () => {
        const older = damaged("tester--main-plan-20261001-100000.md");
        const newer = damaged("tester--main-plan-20261004-100000.md");
        const result = run(LIST_START);
        expect(result.exitCode).toBe(0);
        expect(result.stdout.toString().match(/^PLAN_CANDIDATE=.+$/gm)).toEqual([`PLAN_CANDIDATE=${newer}`, `PLAN_CANDIDATE=${older}`]);
        env.PLAN_FILE = older;
        const selected = run("PLAN_SNAPSHOT=");
        expect(selected.exitCode).toBe(2);
        expect(selected.stderr.toString()).toContain("INVALID_PLAN_ARTIFACT");
    });
});
