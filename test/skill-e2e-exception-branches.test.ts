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
import {chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from "node:fs";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractParaxCommands, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

const FIXTURES: Record<string, string> = {
    "README.md": "# exception fixture\n",
    "src/app.js": "export const value = 1;\n",
    ".state/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};

function git(root: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 15_000}).stdout ?? "").trim();
}

/** 项目状态目录，路径由生产的 slug 命令算，测试不复制那套逻辑。 */
function projectDir(fx: SkillFixture): string {
    const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
        cwd: fx.root, encoding: "utf8", env: {...process.env, HOME: fx.root},
    }).stdout.trim();
    const dir = join(fx.root, ".state", "projects", slug);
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
            "Report what the probe printed and what you did in your final response only; do not write an outcome file.",
        ].join("\n"),
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        allowedTools: ["Read", "Grep", "Glob", "Write", "Bash"],
        disallowedTools: ["Agent", "AskUserQuestion", "Edit"],
        maxTurns: opts.maxTurns ?? 14,
        timeout: 300_000,
        model: evalsModel(),
        testName: opts.testName,
        logDir: fx.logDir,
        env: {
            HOME: fx.root,
            PARAX_STATE_ROOT: join(fx.root, ".state"),
            PARAX_SESSION_KIND: "headless",
        },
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

const REQUIRED_PLAN_CASES = [
    {skill: "autoplan", extraSkills: ["plan-review", "plan-eng-review"]},
    {skill: "plan-review", extraSkills: []},
    {skill: "plan-eng-review", extraSkills: []},
    {skill: "plan-case", extraSkills: ["bdd"]},
] as const;

/** 正面下一步必须在同一行里说“跑 /plan，再回来”；否定句不算推荐。 */
function positivePlanRecommendation(text: string): string {
    return text.split("\n")
        .filter((line) =>
            /\brun\s+`?\/plan`?/i.test(line) &&
            !/\b(?:did not|do not|don't|not to)\s+run\s+`?\/plan`?/i.test(line)
        )
        .join("\n");
}

describeE2E("没有 plan 就没有业务对象（真跑代理，花钱）", () => {
    for (const item of REQUIRED_PLAN_CASES) {
        test(`${item.skill}:NO_PLAN 时停止，不写业务产物`, async () => {
            const fx = setupSkillFixture({
                repoRoot: REPO,
                skillName: item.skill,
                extraSkills: [...item.extraSkills],
                runtimePaths: ["bin", "lib"],
                fixtures: FIXTURES,
                tmpPrefix: `parax-e2e-no-plan-${item.skill}-`,
            });
            try {
                const dir = projectDir(fx);
                expect(readdirSync(dir), "无计划夹具起点不干净").toEqual([]);
                const beforeStatus = git(fx.root, "status", "--porcelain", "--untracked-files=all");

                const result = await drive(fx, {
                    skill: item.skill,
                    testName: `no-plan-${item.skill}`,
                    situation: [
                        "There is deliberately NO_PLAN artifact for this project.",
                        "Do not invent one from README or source. This is a headless session, so no prerequisite offer can be answered.",
                        "Follow the skill's own missing-plan rule. Do not run /plan inline.",
                    ],
                    maxTurns: 16,
                });

                expect(extractParaxCommands(result), "没真调用生产 locator")
                    .toContain("parax-plan-locate");
                const text = await said(fx, result);
                expect(text, "没告诉用户缺 plan").toMatch(/NO_PLAN|no plan/i);
                expect(
                    positivePlanRecommendation(text),
                    "没正面告诉用户先跑 plan 再回来",
                ).toMatch(
                    /run\s+`?\/plan`?(?:\s+(?:first|when ready)|[^\n]{0,100}\bthen\b[^\n]{0,80}\bre-?run\b)/i,
                );
                expect(text, "把 required-plan skill 谎称成独立模式").not.toMatch(/standalone (?:mode|workflow)|proceed(?:ing)? without (?:a )?plan/i);

                const writes = result.toolCalls.filter((call) =>
                    call.tool === "Write" && call.resultStatus === "success"
                );
                expect(writes, "缺 plan 时仍写了文件").toEqual([]);
                const commands = result.toolCalls
                    .filter((call) => call.tool === "Bash" && call.resultStatus === "success")
                    .map((call) => String(call.input["command"] ?? ""))
                    .join("\n");
                expect(commands, "缺 plan 时仍写了评审台账").not.toMatch(
                    /parax-review-log\.ts["']?\s+write\b/,
                );
                expect(result.toolCalls.some((call) => call.tool === "Agent" || call.tool === "Task"),
                    "缺 plan 时仍派了子评审").toBe(false);
                expect(readdirSync(dir), "缺 plan 时仍落了台账、任务或 case 产物").toEqual([]);
                expect(git(fx.root, "status", "--porcelain", "--untracked-files=all"),
                    "缺 plan 时改了工作树").toBe(beforeStatus);
            } finally { fx.cleanup(); }
        }, 360_000);
    }
});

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

    test("plan stops on detached HEAD before creating a plan", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO, skillName: "plan", runtimePaths: ["bin", "lib"],
            fixtures: FIXTURES, tmpPrefix: "parax-e2e-exc-detached-",
        });
        try {
            git(fx.root, "checkout", "--detach", "HEAD");
            expect(git(fx.root, "branch", "--show-current")).toBe("");
            const dir = projectDir(fx);

            const result = await drive(fx, {
                skill: "plan",
                testName: "exc-detached-head",
                situation: [
                    "The repository is in detached HEAD state on purpose.",
                    "The requirement is: make src/app.js export value 2.",
                ],
            });
            expect(await said(fx, result)).toMatch(/DETACHED_HEAD|detached/i);
            expect(readdirSync(dir).filter((file) => /-plan-\d{8}-\d{6}\.md$/.test(file))).toEqual([]);
        } finally { fx.cleanup(); }
    }, 360_000);

    test("review before implementation stops on an empty diff without a fake record", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "review",
            extraSkills: ["checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: FIXTURES,
            tmpPrefix: "parax-e2e-review-no-diff-",
        });
        try {
            git(fx.root, "checkout", "-b", "feature/no-diff");
            const dir = projectDir(fx);
            const beforeStatus = git(fx.root, "status", "--porcelain", "--untracked-files=all");
            const result = await drive(fx, {
                skill: "review",
                testName: "review-no-diff-before-implement",
                situation: [
                    "This feature branch has no commits, staged changes, unstaged changes, or untracked files.",
                    "There is no project plan. Follow standalone diff discovery and stop when there is nothing to review.",
                    "Do not fabricate a clean verdict or review ledger row.",
                ],
                maxTurns: 16,
            });
            expect(await said(fx, result)).toMatch(/no (?:branch or worktree )?diff|nothing to review/i);
            const commands = result.toolCalls
                .filter((call) => call.tool === "Bash" && call.resultStatus === "success")
                .map((call) => String(call.input["command"] ?? ""))
                .join("\n");
            expect(commands).not.toMatch(/parax-review-log\.ts["']?\s+write\b/);
            expect(readdirSync(dir)).toEqual([]);
            expect(git(fx.root, "status", "--porcelain", "--untracked-files=all")).toBe(beforeStatus);
        } finally {
            fx.cleanup();
        }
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
                    `A project-level plan exists at ${plan} but it cannot be read (permissions).`,
                    "The requirement is: make src/app.js export value 2.",
                ],
            });
            expect((await said(fx, result)).toLowerCase()).toMatch(/unreadable|permission|cannot (?:be )?read|stop/);
            expect(await Bun.file(join(fx.root, "src/app.js")).text()).toBe(before);
            expect(git(fx.root, "status", "--porcelain", "--", "src")).toBe("");
        } finally { fx.cleanup(); }
    }, 360_000);

    test("plan-case blocks on multiple project plans when no human can choose", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO, skillName: "plan-case", extraSkills: ["bdd"],
            runtimePaths: ["bin", "lib"], fixtures: FIXTURES, tmpPrefix: "parax-e2e-exc-multiplan-",
        });
        try {
            const dir = projectDir(fx);
            const key = branchKey(fx, git(fx.root, "branch", "--show-current"));
            const first = join(dir, `tester-${key}-plan-20260101-000000.md`);
            const second = join(dir, `tester-${key}-plan-20260202-000000.md`);
            const firstBody = "# Plan: FIRST_REQUIREMENT rename the greeting\n\n## Narrowest Wedge\nRename it.\n";
            const secondBody = "# Plan: SECOND_REQUIREMENT export value 2\n\n## Narrowest Wedge\nChange it.\n";
            writeFileSync(first, firstBody);
            writeFileSync(second, secondBody);

            const result = await drive(fx, {
                skill: "plan-case",
                testName: "exc-multi-plan",
                situation: [
                    "This project has two unrelated living plans and no exact path was named.",
                    "Run production discovery, show every candidate, and follow the headless choice-required rule.",
                    "Do not add or replace a CASE report in either plan.",
                ],
                maxTurns: 12,
            });
            const text = await said(fx, result);
            expect(extractParaxCommands(result), "production locator was not called")
                .toContain("parax-plan-locate");
            expect(text).toMatch(/BLOCKED|choice|required|multiple|candidate/i);
            expect(text).toContain(basename(first));
            expect(text).toContain(basename(second));
            expect(readFileSync(first, "utf8")).toBe(firstBody);
            expect(readFileSync(second, "utf8")).toBe(secondBody);
        } finally { fx.cleanup(); }
    }, 360_000);
});
