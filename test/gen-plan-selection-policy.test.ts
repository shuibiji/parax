/**
 * @fileoverview 验证计划选择规则的参数分支和生成脚本的真实读取
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {slugify} from "../bin/parax-slug.ts";
import {replacePlanBase} from "../lib/plan-artifact.ts";
import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";

const ROOT = join(import.meta.dir, "..");
let directory: string;
let planDirectory: string;
let env: Record<string, string | undefined>;

beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "plan-selection-"));
    env = {...process.env, HOME: join(directory, "home"), TMPDIR: join(directory, "tmp"),
        PARAX_STATE_ROOT: join(directory, "state"), PARAX_ROOT: ROOT,
        SLUG: slugify(directory), _BRANCH: "main"};
    mkdirSync(env.HOME!, {recursive: true});
    mkdirSync(env.TMPDIR!, {recursive: true});
    planDirectory = join(env.PARAX_STATE_ROOT!, "projects", env.SLUG!);
    mkdirSync(planDirectory, {recursive: true});
    const result = Bun.spawnSync(["git", "init", "-q", "-b", "main"], {
        cwd: directory, env, stdout: "pipe", stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
});

afterEach(() => {
    rmSync(directory, {recursive: true, force: true});
});

/**
 * 写入可由正式读取命令解析的计划
 * @param name 规范文件名
 */
function plan(name: string): string {
    const path = join(planDirectory, name);
    writeFileSync(path, replacePlanBase("# Plan\n", {
        supersedes: null, restorePoint: null, independentReviewEvidence: null,
        sections: {
            problemStatement: name, motivation: null, constraints: null,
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
 * 执行生成规则中的指定脚本
 * @param marker 脚本起始标记
 * @param skillName 引用规则的 Skill
 */
function run(marker = "PARAX_PLAN_DEFAULT_SELECTION_BEGIN", skillName?: string) {
    const block = genPlanSelectionPolicy("required", skillName)
        .match(new RegExp("```bash\\n(# " + marker + "[\\s\\S]*?)\\n```"))?.[1];
    expect(block).toBeDefined();
    return Bun.spawnSync(["bash", "-c", block!], {
        cwd: directory, env, stdout: "pipe", stderr: "pipe", timeout: 10_000,
    });
}

describe("Plan selection generator", () => {
    test.each([undefined, "", "invalid", "constructor", "__proto__"])("rejects mode %s", (mode) => {
        expect(() => genPlanSelectionPolicy(mode)).toThrow("unknown plan selection mode");
    });

    test.each(["required", "plan-review", "plan-design-review", "choose", "standalone", "skip"])(
        "renders no-plan handling for %s", (mode) => {
            const output = genPlanSelectionPolicy(mode);
            expect(output).toContain("Interpret `NO_PLAN`");
            expect(output).toContain("An explicit or carried path that cannot be read is an error");
            expect(output).toContain("Never choose a candidate by position");
        },
    );

    test("returns NO_PLAN without a matching canonical file", () => {
        plan("tester--topic-plan-20261004-100000.md");
        writeFileSync(join(planDirectory, "tester--main-plan-draft.md"), "draft");
        const result = run();
        expect(result.exitCode).toBe(0);
        expect(result.stdout.toString()).toBe("NO_PLAN\n");
    });

    test.each([
        ["current branch without output", "PARAX_PLAN_DEFAULT_SELECTION_BEGIN", "plan-eng-review", 1, "main", false],
        ["current branch with partial output", "PARAX_PLAN_DEFAULT_SELECTION_BEGIN", "plan-eng-review", 1, "main", true],
        ["engineering fallback without output", "PARAX_PLAN_DEFAULT_SELECTION_BEGIN", "plan-eng-review", 2, "topic", false],
        ["engineering fallback with partial output", "PARAX_PLAN_DEFAULT_SELECTION_BEGIN", "plan-eng-review", 2, "topic", true],
        ["candidate listing without output", "PARAX_PLAN_CANDIDATE_LIST_BEGIN", undefined, 1, "topic", false],
        ["candidate listing with partial output", "PARAX_PLAN_CANDIDATE_LIST_BEGIN", undefined, 1, "topic", true],
    ] as const)("propagates discovery failure for %s", (_, marker, skillName, failureCall, branch, partial) => {
        const partialPlan = plan(`tester--${branch}-plan-20261004-100000.md`);
        const counter = failFindOnCall(failureCall, partial ? partialPlan : "");
        const result = run(marker, skillName);
        expect(readFileSync(counter, "utf8").trim()).toBe(String(failureCall));
        expect(result.exitCode).toBe(23);
        expect(result.stderr.toString()).toContain("find: simulated enumeration failure");
        expect(result.stdout.toString()).toBe("");
    });

    test("engineering selects the newest project Plan when its branch has none", () => {
        const older = plan("z-user--topic-a-plan-20261001-100000.md");
        const selected = plan("a-user--topic-b-plan-20261004-100000.md");
        utimesSync(older, new Date("2026-10-05"), new Date("2026-10-05"));
        utimesSync(selected, new Date("2026-10-01"), new Date("2026-10-01"));
        const result = run(undefined, "plan-eng-review");
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const lines = result.stdout.toString().trim().split("\n");
        expect(lines[0]).toBe(`PLAN_SELECTED=${selected}`);
        expect(JSON.parse(lines[1]!).planPath).toBe(selected);
        expect(run(undefined, "autoplan").stdout.toString()).toBe("NO_PLAN\n");
    });

    test("engineering prefers its branch even when another branch has a newer Plan", () => {
        const selected = plan("tester--main-plan-20261001-100000.md");
        plan("tester--topic-main-plan-20261004-100000.md");
        const result = run(undefined, "plan-eng-review");
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().split("\n")[0]).toBe(`PLAN_SELECTED=${selected}`);
    });

    test("engineering returns NO_PLAN when the project has no canonical candidate", () => {
        writeFileSync(join(planDirectory, "tester--topic-plan-draft.md"), "draft");
        const result = run(undefined, "plan-eng-review");
        expect(result.exitCode).toBe(0);
        expect(result.stdout.toString()).toBe("NO_PLAN\n");
    });

    test("engineering stops on a malformed selected project Plan", () => {
        plan("tester--topic-a-plan-20261001-100000.md");
        writeFileSync(join(planDirectory, "tester--topic-b-plan-20261004-100000.md"), "invalid");
        const result = run(undefined, "plan-eng-review");
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout.toString()).not.toContain("PLAN_SELECTED=");
        expect(result.stderr.toString().length).toBeGreaterThan(0);
    });

    test("engineering does not replace a malformed branch Plan with another branch", () => {
        writeFileSync(join(planDirectory, "tester--main-plan-20261001-100000.md"), "invalid");
        plan("tester--topic-plan-20261004-100000.md");
        const result = run(undefined, "plan-eng-review");
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout.toString()).not.toContain("PLAN_SELECTED=");
    });

    test("selects the latest timestamp across different authors regardless of mtime", () => {
        const older = plan("z-user--main-plan-20261001-100000.md");
        const newer = plan("a-user--main-plan-20261004-100000.md");
        utimesSync(older, new Date("2026-10-05"), new Date("2026-10-05"));
        utimesSync(newer, new Date("2026-10-01"), new Date("2026-10-01"));
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const lines = result.stdout.toString().trim().split("\n");
        expect(lines[0]).toBe(`PLAN_SELECTED=${newer}`);
        expect(JSON.parse(lines[1]!).planPath).toBe(newer);
    });

    test.each(["main", "topic-main"])("matches the whole branch segment for %s", (branch) => {
        env._BRANCH = branch;
        const selected = plan(`test-user--${branch}-plan-20261004-100000.md`);
        plan(`other-user--topic-${branch}-plan-20261004-120000.md`);
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().split("\n")[0]).toBe(`PLAN_SELECTED=${selected}`);
    });

    test("does not infer a branch from an ambiguous filename", () => {
        plan("tester-topic-main-plan-20261004-120000.md");
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("NO_PLAN\n");
    });

    test("keeps engineering checklists out of every candidate scan", () => {
        const selected = plan("tester--test-plan-20261004-100000.md");
        writeFileSync(join(planDirectory, "tester-main-eng-review-test-plan-20261005-100000.md"), "# Test Plan\n");
        writeFileSync(join(planDirectory, "tester--main--extra-plan-20261006-100000.md"), "invalid filename");
        for (const [marker, skillName] of [
            ["PARAX_PLAN_DEFAULT_SELECTION_BEGIN", "plan-eng-review"],
            ["PARAX_PLAN_CANDIDATE_LIST_BEGIN", undefined],
        ] as const) {
            const result = run(marker, skillName);
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(result.stdout.toString()).toContain(selected);
            expect(result.stdout.toString()).not.toContain("eng-review-test-plan");
            expect(result.stdout.toString()).not.toContain("main--extra");
        }
        env._BRANCH = "test";
        expect(run().stdout.toString()).toContain(`PLAN_SELECTED=${selected}`);
    });

    test("breaks equal timestamp ties by filename", () => {
        plan("a--main-plan-20261004-100000.md");
        const selected = plan("z--main-plan-20261004-100000.md");
        const result = run();
        expect(result.exitCode).toBe(0);
        expect(result.stdout.toString().split("\n")[0]).toBe(`PLAN_SELECTED=${selected}`);
    });

    test("propagates a malformed selected Plan without falling back", () => {
        plan("tester--main-plan-20261001-100000.md");
        writeFileSync(join(planDirectory, "tester--main-plan-20261004-100000.md"), "invalid");
        const result = run();
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout.toString()).not.toContain("PLAN_SELECTED=");
        expect(result.stderr.toString().length).toBeGreaterThan(0);
    });

    test("lists every project candidate with its strict snapshot in timestamp order", () => {
        const older = plan("z--main-plan-20261001-100000.md");
        const newer = plan("a--topic-plan-20261004-100000.md");
        const result = run("PARAX_PLAN_CANDIDATE_LIST_BEGIN");
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const lines = result.stdout.toString().trim().split("\n");
        expect(lines.filter((line) => line.startsWith("PLAN_CANDIDATE=")))
            .toEqual([`PLAN_CANDIDATE=${newer}`, `PLAN_CANDIDATE=${older}`]);
        expect(lines.filter((line) => line.startsWith("{")).map((line) =>
            basename(JSON.parse(line).planPath)))
            .toEqual([basename(newer), basename(older)]);
    });
});
