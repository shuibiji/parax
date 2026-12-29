/**
 * @fileoverview 验证计划选择规则的参数分支和生成脚本的真实读取
 */
import {projectRows, seedPlan} from "./helpers/artifact-handoff.ts";
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, delimiter, join} from "node:path";
import {withProjectWrite} from "../lib/db";
import {replacePlanBase} from "../lib/services/plan.ts";
import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";

const ROOT = join(import.meta.dir, "..");
const DEFAULT_START = "# PARAX_PLAN_DEFAULT_SELECTION_BEGIN";
const LIST_START = "# PARAX_PLAN_CANDIDATE_LIST_BEGIN";
let directory: string;
let planDirectory: string;
let env: Record<string, string | undefined>;

/**
 * 写入可由正式读取命令解析的计划
 * @param name 规范方案键
 * @param problemStatement 写入计划正文的目标
 * @param branch 独立保存的分支名
 */
function plan(name: string, problemStatement = name, branch = "main"): string {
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
    }), branch);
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
 * @param branch 方案所属分支
 */
function damaged(key: string, branch = "main") {
    const ref = plan(key, undefined, branch);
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

    test("only the no-plan action and the final handoff vary by mode", () => {
        const phase = "Pass the same exact\n`PLAN_FILE` through every remaining phase.";
        const stage = "Pass the same exact\n`PLAN_FILE` through every remaining stage and downstream handoff.";
        const common = new Set<string>();
        for (const [mode, action, handoff] of [
            ["required", "go to the Prerequisite Skill Offer; this stage requires a plan.", stage],
            ["plan-review", "STOP, report that standalone Plan Review requires one existing formal Plan, and recommend `/parax-plan`.", phase],
            ["plan-design-review", "STOP, report that standalone Plan Design Review requires one existing formal Plan, and recommend `/parax-plan`.", phase],
            ["choose", "continue to the consumer's explicit no-plan mode fork; do not assume a mode.", stage],
            ["standalone", "continue in standalone mode; no plan-scoped checks apply.", stage],
            ["skip", "skip this plan-file report; the run remains valid without a plan.", stage],
        ] as const) {
            const policy = genPlanSelectionPolicy(mode);
            const exit = `\n\n\`NO_PLAN\` → ${action}\n\n`;
            expect(policy, mode).toContain(exit);
            expect(policy, mode).toContain("For a successful, nonempty list, show each exact reference with its parsed `planBase.title` and `planBase.sections.problemStatement`");
            expect(policy.endsWith(handoff), mode).toBe(true);
            common.add(policy.slice(0, -handoff.length).replace(exit, "\n\n"));
        }
        expect(common.size).toBe(1);
    });

    test("explicit writeback lists candidates without selecting a default", () => {
        const output = genPlanSelectionPolicy("explicit");
        expect(output).toContain("# PARAX_PLAN_CANDIDATE_LIST_BEGIN");
        expect(output).not.toContain("PARAX_PLAN_DEFAULT_SELECTION");
        expect(output).toContain("Never use a carried reference without authorization");
        expect(output).toContain("`NO_PLAN` → keep the approved images and skip Plan writeback.");
        expect(output.endsWith("Pass the same exact\n`PLAN_FILE` through every remaining stage and downstream handoff.")).toBe(true);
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
        const selected = plan("a-user--topic-a-plan-20261001-100000.md", undefined, "topic-a");
        const older = plan("z-user--topic-b-plan-20261004-100000.md", undefined, "topic-b");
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
        const other = plan("tester--topic-main-plan-20261004-100000.md", undefined, "topic-main");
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
        const selected = plan("tester--head-plan-20261001-100000.md", undefined, "HEAD");
        const other = plan("tester--topic-plan-20261004-100000.md", undefined, "topic");
        modified(selected, 1);
        modified(other, 2);
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().split("\n")[0]).toBe(`PLAN_SELECTED=${selected}`);
    });

    test("reports a query error when the state root is a regular file", () => {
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
        const valid = plan("tester--topic-a-plan-20261001-100000.md", undefined, "topic-a");
        const malformed = damaged("tester--topic-b-plan-20261004-100000.md", "topic-b");
        modified(valid, new Date("2026-10-01"));
        modified(malformed, new Date("2026-10-05"));
        const result = run();
        expect(result.exitCode).toBe(2);
        expect(result.stdout.toString()).toBe("");
        expect(result.stderr.toString()).toContain("INVALID_PLAN_ARTIFACT");
        expect(result.stderr.toString()).toContain(malformed);
    });

    test("does not replace a malformed branch Plan with another branch", () => {
        const malformed = damaged("tester--main-plan-20261001-100000.md");
        plan("tester--topic-plan-20261004-100000.md", undefined, "topic");
        const result = run();
        expect(result.exitCode).toBe(2);
        expect(result.stdout.toString()).toBe("");
        expect(result.stderr.toString()).toContain("INVALID_PLAN_ARTIFACT");
        expect(result.stderr.toString()).toContain(malformed);
    });

    test("selects the most recently modified Plan across authors even when its key timestamp is older", () => {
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

    test.each(["main", "topic-main"])("matches the recorded branch for %s", (branch) => {
        env._BRANCH = branch;
        const selected = plan("test-user--topic-plan-20261004-100000.md", undefined, branch);
        const other = plan(`other-user--main-plan-20261004-120000.md`, undefined, `topic-${branch}`);
        modified(selected, 1);
        modified(other, 2);
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().split("\n")[0]).toBe(`PLAN_SELECTED=${selected}`);
    });

    test("does not treat a longer branch that starts with the current branch as the current branch", () => {
        const selected = plan("alice--topic-plan-20261001-100000.md", undefined, "main");
        const longer = plan("alice--main-plan-20261024-100000.md", undefined, "main-plan-editor");
        modified(selected, new Date("2026-10-01"));
        modified(longer, new Date("2026-10-24"));
        const result = run();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().split("\n")[0]).toBe(`PLAN_SELECTED=${selected}`);
    });

    test.each([DEFAULT_START, LIST_START])("%s ignores an unregistered file with a canonical key", (marker) => {
        withProjectWrite(env.PARAX_STATE_ROOT!, env.SLUG!, () => undefined);
        const empty = run(marker);
        expect(empty.exitCode, empty.stderr.toString()).toBe(0);
        expect(empty.stdout.toString()).toBe("NO_PLAN\n");
        writeFileSync(join(planDirectory, "tester--main-plan-20261004-100000.md"), "# Plan: Unregistered\n");
        const result = run(marker);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("NO_PLAN\n");
    });

    test("breaks equal modification times by the later Plan key", () => {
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
        expect(result.exitCode).toBe(2);
        expect(result.stdout.toString()).toBe("");
        expect(result.stderr.toString()).toContain("INVALID_PLAN_ARTIFACT");
        expect(result.stderr.toString()).toContain(malformed);
    });

    test("lists each candidate with its reference, title and Problem Statement in descending key timestamp order", () => {
        const olderGoal = "Support offline export.";
        const newerGoal = "Reduce startup time.";
        const older = plan("z--main-plan-20261001-100000.md", olderGoal);
        const newer = plan("a--topic-plan-20261004-100000.md", newerGoal, "topic");
        const result = run(LIST_START);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const lines = result.stdout.toString().trim().split("\n");
        expect(lines).toHaveLength(4);
        for (const [index, planPath, problemStatement] of [[0, newer, newerGoal], [2, older, olderGoal]] as const) {
            expect(lines[index]).toBe(`PLAN_CANDIDATE=${planPath}`);
            expect(JSON.parse(lines[index + 1]!)).toEqual({planPath, planBase: {title: "Select the current Plan", sections: {problemStatement}}});
        }
    });

    test("lists the summaries on both sides of an invalid title", () => {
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

    test("lists summaries but rejects a selected invalid title", () => {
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
