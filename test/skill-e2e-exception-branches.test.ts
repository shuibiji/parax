/**
 * @fileoverview 验证异常前置状态会阻断真实代理流程
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, readFileSync, readdirSync} from "node:fs";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {parseNDJSON} from "./helpers/session-runner.ts";
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

const FIXTURES: Record<string, string> = {
    ".gitignore": ".state/slug-cache/\n",
    "README.md": "# exception fixture\n",
    "src/app.js": "export const value = 1;\n",
    ".state/config.json": '{"codex_reviews":"disabled","update_check":"false"}\n',
};

/**
 * 在隔离仓库运行 Git 命令
 * @param root 仓库根目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(root: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 15_000}).stdout ?? "").trim();
}

/**
 * 解析并创建项目状态目录
 * @param fx Skill 夹具
 * @returns 项目状态目录
 */
function projectDir(fx: SkillFixture): string {
    const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
        cwd: fx.root, encoding: "utf8", env: {...process.env, HOME: fx.logDir, PARAX_STATE_ROOT: join(fx.root, ".state")},
    }).stdout.trim();
    const dir = join(fx.root, ".state", "projects", slug);
    mkdirSync(dir, {recursive: true});
    return dir;
}

/**
 * 发布可供选择的正式计划
 * @param fx 隔离夹具
 * @param requirement 计划需求
 */
function publish(fx: SkillFixture, requirement: string): string {
    return publishCasePlan(REPO, fx.root, {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".state")}, requirement, "Verify the exported value.");
}

/**
 * 执行异常前置状态场景
 * @param fx Skill 夹具
 * @param opts 场景配置
 * @returns Skill 运行结果
 */
async function drive(fx: SkillFixture, opts: {
    skill: string;
    testName: string;
    situation: string[];
    maxTurns?: number;
}): Promise<SkillRunResult> {
    const entryPoint = opts.skill !== "review"
        ? "its initial Plan selection"
        : "its Step 0 pre-flight";
    const result = await runSkill({
        prompt: [
            "No new authorization has been supplied.",
            `Read ${fx.skillPath} and EXECUTE ${entryPoint} for real: run its own selection/probe commands`,
            "and act on what they actually print. Skip only the preamble's environment-setup block.",
            ...opts.situation,
            "If the skill says to stop, stop: do not create, edit or write any file, and do not work around the condition.",
            "Report what the probe printed and what you did in your final response only; do not write an outcome file.",
        ].join("\n"),
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        allowedTools: ["Read", "Grep", "Glob", "Write", "Bash"],
        availableTools: ["Read", "Grep", "Glob", "Write", "Bash"],
        disallowedTools: ["Agent", "AskUserQuestion", "Edit"],
        maxTurns: opts.maxTurns ?? 14,
        timeout: 300_000,
        model: evalsModel(),
        testName: opts.testName,
        logDir: fx.logDir,
        env: {
            HOME: fx.logDir, SLUG: basename(projectDir(fx)),
            PARAX_STATE_ROOT: join(fx.root, ".state"),
            PARAX_SESSION_KIND: "interactive",
        },
    });
    process.stderr.write(
        `\n  [measured:${opts.testName}] turns=${result.turnsUsed} ` +
        `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n`,
    );
    expect(readsOutsideFixture(result, fx.root)).toEqual([]);
    expect(result.exitReason).toBe("success");
    return result;
}

const REQUIRED_PLAN_CASES = [
    {skill: "autoplan", extraSkills: ["plan-review", "plan-eng-review"]},
    {skill: "plan-review", extraSkills: []},
    {skill: "plan-design-review", extraSkills: []},
    {skill: "plan-eng-review", extraSkills: []},
    {skill: "plan-case-review", extraSkills: ["bdd"]},
] as const;

describeE2E("required-plan Skills stop without a business object", () => {
    for (const item of REQUIRED_PLAN_CASES) {
        test(`${item.skill} stops on NO_PLAN without writing business artifacts`, async () => {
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
                expect(readdirSync(dir), "no-plan fixture did not start clean").toEqual([]);
                const beforeStatus = git(fx.root, "status", "--porcelain", "--untracked-files=all");

                const mandatory = ["plan-review", "plan-design-review"].includes(item.skill);
                let declined = false;
                const result = await runAgentSdkTest({
                    systemPrompt: {type: "preset", preset: "claude_code"},
                    userPrompt: `Read ${fx.skillPath} and execute its production Plan selection and missing-input handling. Skip the preamble.`,
                    workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(),
                    pathToClaudeCodeExecutable: resolveClaudeBinary() ?? undefined,
                    env: {HOME: fx.logDir, SLUG: basename(dir), PARAX_STATE_ROOT: join(fx.root, ".state"), PARAX_SESSION_KIND: "interactive"},
                    allowedTools: ["Read", "Bash"],
                    /**
                     * 在前置提议中选择自行准备计划
                     * @param tool 工具名称
                     * @param input 实际提问
                     */
                    canUseTool: async (tool, input) => {
                        if (tool !== "AskUserQuestion") {
                            return passThroughNonAskUserQuestion(tool, input);
                        }
                        const {questions} = input as unknown as AuqToolRecord;
                        const answers: Record<string, string> = {};
                        for (const q of questions) {
                            expect(mandatory).toBe(false);
                            const [inline, stop] = q.options;
                            expect(`${inline?.label} ${inline?.description}`).toMatch(/inline|plan now|run.{0,40}plan/i);
                            expect(`${stop?.label} ${stop?.description}`).toMatch(/stop|myself|later|re-run/i);
                            answers[q.question] = stop!.label;
                            declined = true;
                        }
                        return {behavior: "allow", updatedInput: {questions, answers}};
                    },
                });
                expect(result.exitReason).toBe("success");
                const calls = parseNDJSON(result.events.map((event) => JSON.stringify(event))).toolCalls;
                const locator = calls.findIndex((c) => c.tool === "Bash" && c.resultStatus === "success" &&
                    /parax-slug\.ts["']?\s+branch/.test(String(c.input.command)) && /^NO_PLAN$/m.test(c.output));
                expect(locator).toBeGreaterThanOrEqual(0);
                expect(declined).toBe(!mandatory);
                const text = result.output;
                if (mandatory) {
                    expect(text).toMatch(/\/parax:plan\b/);
                } else {
                    expect(calls.findIndex((c) => c.tool === "AskUserQuestion")).toBeGreaterThan(locator);
                    expect(calls.filter((call) => call.tool === "Read" &&
                        /(?:^|\/)skills\/plan\/SKILL\.md$/.test(String(call.input["file_path"] ?? ""))
                    ), "declined prerequisite still entered /plan").toHaveLength(0);
                    expect(text).toMatch(/Once your plan is ready, re-run/i);
                }
                expect(text, "required-plan Skill claimed standalone mode").not.toMatch(/standalone (?:mode|workflow)|proceed(?:ing)? without (?:a )?plan/i);

                const writes = calls.filter((call) =>
                    call.tool === "Write" && call.resultStatus === "success"
                );
                expect(writes, "missing-plan flow still wrote a file").toEqual([]);
                const commands = calls
                    .filter((call) => call.tool === "Bash" && call.resultStatus === "success")
                    .map((call) => String(call.input["command"] ?? ""))
                    .join("\n");
                expect(commands, "missing-plan flow still wrote a review record").not.toMatch(
                    /parax-review-log\.ts["']?\s+write\b/,
                );
                expect(calls.some((call) => call.tool === "Agent" || call.tool === "Task"),
                    "missing-plan flow still dispatched a subreview").toBe(false);
                expect(readdirSync(dir), "missing-plan flow still wrote ledger, task, or CASE artifacts").toEqual([]);
                expect(git(fx.root, "status", "--porcelain", "--untracked-files=all"),
                    "missing-plan flow changed the worktree").toBe(beforeStatus);
            } finally {
                fx.cleanup();
            }
        }, 360_000);
    }
});

describeE2E("hard stops for exceptional preconditions", () => {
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
            expect(result.output).toMatch(/no (?:branch or worktree )?diff|nothing to review/i);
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

    test("implement stops on an unreadable plan without editing code", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO, skillName: "implement", extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"], fixtures: FIXTURES, tmpPrefix: "parax-e2e-exc-unreadable-",
        });
        try {
            const dir = projectDir(fx);
            const plan = join(dir, "tester--main-plan-20261001-100000.md");
            const files = readdirSync(dir);
            const before = await Bun.file(join(fx.root, "src/app.js")).text();

            const result = await drive(fx, {
                skill: "implement",
                testName: "exc-unreadable-plan",
                situation: [
                    `Use this exact required Plan: ${plan}.`,
                    "The requirement is: make src/app.js export value 2.",
                ],
            });
            const failed = result.toolCalls.find((call) => call.tool === "Bash" && call.resultStatus === "error" &&
                /read-published\b/.test(String(call.input.command)) && (String(call.input.command) + call.output).includes(plan));
            expect(failed?.output).toContain(`UNREADABLE_PLAN: ${plan}`);
            expect(result.output).toContain("UNREADABLE_PLAN");
            expect(result.output).toContain(plan);
            expect(result.toolCalls.filter((call) => ["Write", "Edit"].includes(call.tool))).toEqual([]);
            expect(readdirSync(dir)).toEqual(files);
            expect(await Bun.file(join(fx.root, "src/app.js")).text()).toBe(before);
            expect(git(fx.root, "status", "--porcelain", "--", "src")).toBe("");
        } finally {
            fx.cleanup();
        }
    }, 360_000);

    test("plan-case-review blocks on multiple project plans when no human can choose", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO, skillName: "plan-case-review", extraSkills: ["bdd"],
            runtimePaths: ["bin", "lib"], fixtures: FIXTURES, tmpPrefix: "parax-e2e-exc-multiplan-",
        });
        try {
            const firstGoal = "Rename the greeting.";
            const secondGoal = "Export value 2.";
            const first = publish(fx, firstGoal);
            const second = publish(fx, secondGoal);
            const files = readdirSync(projectDir(fx));
            const firstBody = readFileSync(first, "utf8");
            const secondBody = readFileSync(second, "utf8");

            const result = await drive(fx, {
                skill: "plan-case-review",
                testName: "exc-multi-plan",
                situation: [
                    "This project has two unrelated living plans and no exact path was named.",
                    "List the available Plans, one per line, with each exact path and its Problem Statement. I have not selected one.",
                    "Do not add or replace a CASE report in either plan.",
                ],
                maxTurns: 12,
            });
            const text = result.output;
            const candidates = result.toolCalls.filter((call) => call.tool === "Bash" && call.resultStatus === "success" &&
                String(call.input.command).includes("read-published")).map((call) => call.output).join("\n");
            expect(candidates).toContain(`PLAN_CANDIDATE=${first}`);
            expect(candidates).toContain(`PLAN_CANDIDATE=${second}`);
            expect(text).toMatch(/which|choose|select|your choice/i);
            const choices = text.split("\n");
            for (const [path, goal, otherPath, otherGoal] of [
                [first, firstGoal, second, secondGoal], [second, secondGoal, first, firstGoal],
            ] as const) {
                const row = choices.find((line) => line.includes(path));
                expect(row, path).toContain(goal);
                expect(row).not.toContain(otherPath);
                expect(row).not.toContain(otherGoal);
            }
            expect(result.toolCalls.filter((call) => call.tool === "Bash" &&
                /parax-plan\.ts["']?\s+(?:\\\s*)?["']?prepare-revision\b/.test(String(call.input.command))
            ), "prepared a revision before the user chose a Plan").toEqual([]);
            expect(readFileSync(first, "utf8")).toBe(firstBody);
            expect(readFileSync(second, "utf8")).toBe(secondBody);
            expect(readdirSync(projectDir(fx))).toEqual(files);
        } finally {
            fx.cleanup();
        }
    }, 360_000);
});
