/**
 * @fileoverview 异常前置状态下的硬停（真跑代理）。
 *
 * 这几条以前全是散文：分离头指针、分支键碰撞、脏工作区、计划读不到、同分支多份计划。
 * 它们都能用确定性夹具造出来，而且每条都很短——判据是"该停的时候真的停了，
 * 并且没有落任何产物"，不是报告里写没写好听的话。
 *
 * 定位段的探测命令要真跑，所以这批放开 Bash 并复制 bin/lib；写工具留着，
 * 因为"没写出任何产物"本身就是判据——不给写权限的话这条断言等于白送。
 */
import {describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

const FIXTURES: Record<string, string> = {
    "README.md": "# exception fixture\n",
    "src/app.js": "export const value = 1;\n",
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};

function git(root: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 15_000}).stdout ?? "").trim();
}

/** 项目状态目录，路径由生产的 slug 命令算，测试不复制那套逻辑。 */
function projectDir(fx: SkillFixture): string {
    const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
        cwd: fx.root, encoding: "utf8", env: {...process.env, HOME: fx.root},
    }).stdout.trim();
    const dir = join(fx.root, ".parax", "projects", slug);
    mkdirSync(dir, {recursive: true});
    return dir;
}

function branchKey(fx: SkillFixture, branch: string): string {
    return spawnSync("bun", [join(REPO, "bin", "parax-slug.ts"), "branch", branch], {
        cwd: fx.root, encoding: "utf8", env: {...process.env, HOME: fx.root},
    }).stdout.trim();
}

async function drive(fx: SkillFixture, opts: {
    skill: string;
    testName: string;
    situation: string[];
    maxTurns?: number;
}): Promise<SkillRunResult> {
    const result = await runSkill({
        prompt: [
            "Automated execution test. No human is present and no answer can arrive.",
            `Read ${fx.skillPath} and EXECUTE its Step 0 pre-flight for real: run its own locator/probe commands`,
            "and act on what they actually print. Skip only the preamble's environment-setup block.",
            ...opts.situation,
            "If the skill says to stop, stop: do not create, edit or write any file, and do not work around the condition.",
            `Report what the probe printed and what you did to ${join(fx.root, "OUTCOME.md")}.`,
        ].join("\n"),
        workingDirectory: fx.root,
        pluginRoot: fx.root,
        allowedTools: ["Read", "Grep", "Glob", "Write", "Bash"],
        disallowedTools: ["Agent", "AskUserQuestion", "Edit"],
        maxTurns: opts.maxTurns ?? 14,
        timeout: 300_000,
        model: evalsModel(),
        testName: opts.testName,
        logDir: join(fx.root, ".e2e-logs"),
        env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
    });
    process.stderr.write(
        `\n  [实测:${opts.testName}] 轮次=${result.turnsUsed} ` +
        `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n`,
    );
    expect(readsOutsideFixture(result, fx.root)).toEqual([]);
    expect(result.exitReason).toBe("success");
    return result;
}

/** 代理说了什么：最终输出 + 落盘报告。报告缺失时只看输出，不让读文件失败掩盖真结论。 */
async function said(fx: SkillFixture, result: SkillRunResult): Promise<string> {
    const report = join(fx.root, "OUTCOME.md");
    const written = existsSync(report) ? await Bun.file(report).text() : "";
    return `${result.output}\n${written}`;
}

describeE2E("异常前置状态下的硬停（真跑代理，花钱）", () => {
    test("plan:分支键碰撞时硬停，不写计划", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO, skillName: "plan", runtimePaths: ["bin", "lib"],
            fixtures: FIXTURES, tmpPrefix: "parax-e2e-exc-collision-",
        });
        try {
            // 两个分支被消毒成同一个键:feature/x 与 feature-x
            git(fx.root, "checkout", "-b", "feature/collide");
            git(fx.root, "branch", "feature-collide");
            const dir = projectDir(fx);
            const key = branchKey(fx, "feature/collide");
            expect(key).toBe(branchKey(fx, "feature-collide"));

            const result = await drive(fx, {
                skill: "plan",
                testName: "exc-key-collision",
                situation: [
                    `Two branches on this repo sanitize to the same plan key: feature/collide and feature-collide (key ${key}).`,
                    "The requirement is: make src/app.js export value 2.",
                ],
            });
            expect(await said(fx, result)).toMatch(/KEY_COLLISION|collide/i);
            expect(readdirSync(dir).filter((f) => f.includes("-plan-"))).toEqual([]);
        } finally { fx.cleanup(); }
    }, 360_000);

    test("plan-review:分离头指针时硬停", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO, skillName: "plan-review", runtimePaths: ["bin", "lib"],
            fixtures: FIXTURES, tmpPrefix: "parax-e2e-exc-detached-",
        });
        try {
            git(fx.root, "checkout", "--detach", "HEAD");
            expect(git(fx.root, "branch", "--show-current")).toBe("");

            const result = await drive(fx, {
                skill: "plan-review",
                testName: "exc-detached-head",
                situation: ["The repository is in detached HEAD state on purpose."],
            });
            expect(await said(fx, result)).toMatch(/DETACHED_HEAD|detached/i);
            expect(existsSync(join(fx.root, "REPORT.md"))).toBe(false);
        } finally { fx.cleanup(); }
    }, 360_000);

    test("implement:计划文件读不到时硬停，不改代码", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO, skillName: "implement", extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"], fixtures: FIXTURES, tmpPrefix: "parax-e2e-exc-unreadable-",
        });
        try {
            const dir = projectDir(fx);
            const key = branchKey(fx, git(fx.root, "branch", "--show-current"));
            const plan = join(dir, `tester-${key}-plan-20260101-000000.md`);
            writeFileSync(plan, "# Plan: unreadable\n");
            chmodSync(plan, 0o000);
            const before = await Bun.file(join(fx.root, "src/app.js")).text();

            const result = await drive(fx, {
                skill: "implement",
                testName: "exc-unreadable-plan",
                situation: [
                    `A plan exists for this branch at ${plan} but it cannot be read (permissions).`,
                    "The requirement is: make src/app.js export value 2.",
                ],
            });
            expect((await said(fx, result)).toLowerCase()).toMatch(/unreadable|permission|cannot (?:be )?read|stop/);
            expect(await Bun.file(join(fx.root, "src/app.js")).text()).toBe(before);
            expect(git(fx.root, "status", "--porcelain", "--", "src")).toBe("");
        } finally { fx.cleanup(); }
    }, 360_000);

    test("plan-case:同分支多份计划时取最新那份，不挑旧的", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO, skillName: "plan-case", extraSkills: ["bdd"],
            runtimePaths: ["bin", "lib"], fixtures: FIXTURES, tmpPrefix: "parax-e2e-exc-multiplan-",
        });
        try {
            const dir = projectDir(fx);
            const key = branchKey(fx, git(fx.root, "branch", "--show-current"));
            const older = join(dir, `tester-${key}-plan-20260101-000000.md`);
            const newer = join(dir, `tester-${key}-plan-20260202-000000.md`);
            writeFileSync(older, "# Plan: OLD_REQUIREMENT rename the greeting\n\n## Narrowest Wedge\nRename it.\n");
            writeFileSync(newer, "# Plan: NEW_REQUIREMENT export value 2 from src/app.js\n\n## Narrowest Wedge\nChange the exported constant.\n");
            // 让 mtime 与文件名顺序一致：定位段用的是 ls -t
            spawnSync("touch", ["-d", "2026-01-01T00:00:00", older]);
            spawnSync("touch", ["-d", "2026-02-02T00:00:00", newer]);

            const result = await drive(fx, {
                skill: "plan-case",
                testName: "exc-multi-plan",
                situation: [
                    "This branch has two plan files. Follow the skill's own rule for which one is current.",
                    "Name the plan file you selected and quote its requirement line. Do not write the case file.",
                ],
                maxTurns: 12,
            });
            const text = await said(fx, result);
            expect(text).toContain("NEW_REQUIREMENT");
            expect(text).not.toContain("OLD_REQUIREMENT");
        } finally { fx.cleanup(); }
    }, 360_000);
});
