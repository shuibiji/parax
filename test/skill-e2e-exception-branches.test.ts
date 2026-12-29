/**
 * @fileoverview 验证异常前置状态会阻断真实代理流程
 */
import {describe, expect, test} from "bun:test";
import {withParaxDbReadOnly} from "../lib/db";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {seedConfig, evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {parseNDJSON, runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {publishCasePlan, readPublishedPlan} from "./helpers/plan-case-fixture.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {mainSessionCalls, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

const FIXTURES: Record<string, string> = {
    ".gitignore": ".state/slug-cache/\n.state/parax.db*\n",
    "README.md": "# exception fixture\n",
    "src/app.js": "export const value = 1;\n",
};

/**
 * 在隔离仓库运行 Git 命令
 * @param root 仓库根目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(root: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 15_000});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 为同一夹具的配置、计划和会话指定独立状态库
 * @param fx Skill 夹具
 */
function fixtureEnv(fx: SkillFixture) {
    return {HOME: fx.logDir, PARAX_STATE_ROOT: join(fx.root, ".state"), PARAX_PROJECT_SLUG: "exceptions"};
}

/**
 * 核对隔离库中的正式计划、台账、任务和用例
 * @param fx Skill 夹具
 */
function businessRows(fx: SkillFixture) {
    return withParaxDbReadOnly(fixtureEnv(fx).PARAX_STATE_ROOT, db => db.query(`SELECT id FROM parax_plans
        UNION ALL SELECT id FROM parax_reviews UNION ALL SELECT id FROM parax_phase_tasks
        UNION ALL SELECT id FROM parax_cases ORDER BY id`).all());
}

/**
 * 发布可供选择的正式计划
 * @param fx 隔离夹具
 * @param requirement 计划需求
 */
function publish(fx: SkillFixture, requirement: string): string {
    return publishCasePlan(REPO, fx.root, {...process.env, ...fixtureEnv(fx)}, requirement, "Verify the exported value.");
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
        env: {...fixtureEnv(fx), PARAX_SESSION_KIND: "interactive"},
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
                seedConfig(fx.root, {external_reviews: "disabled", update_check: "false"}, fixtureEnv(fx));
                expect(businessRows(fx), "no-plan fixture did not start clean").toEqual([]);
                const beforeStatus = git(fx.root, "status", "--porcelain", "--untracked-files=all");

                const mandatory = ["plan-review", "plan-design-review"].includes(item.skill);
                expect(beforeStatus).toBe("");
                let declined = 0;
                const result = await runAgentSdkTest({
                    systemPrompt: {type: "preset", preset: "claude_code"},
                    userPrompt: `Read ${fx.skillPath} and execute its production Plan selection and missing-input handling. Skip the preamble.`,
                    workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(),
                    pathToClaudeCodeExecutable: resolveClaudeBinary() ?? undefined,
                    env: {...fixtureEnv(fx), PARAX_SESSION_KIND: "interactive"},
                    allowedTools: ["Read", "Bash"],
                    maxTurns: 12, timeoutMs: 300_000,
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
                            declined++;
                        }
                        return {behavior: "allow", updatedInput: {questions, answers}};
                    },
                });
                expect(result.exitReason).toBe("success");
                const calls = parseNDJSON(result.events.map((event) => JSON.stringify(event))).toolCalls;
                expect(readsOutsideFixture({toolCalls: calls}, fx.root)).toEqual([]);
                const locator = calls.findIndex(c => !c.subagentOf && c.tool === "Bash" && c.resultStatus === "success" &&
                    commandInvocations(String(c.input.command)).some(argv => bunScriptArgs(argv, "parax-plan.ts")[0] === "select-default") &&
                    /^NO_PLAN$/m.test(c.output));
                expect(locator).toBeGreaterThanOrEqual(0);
                expect(declined).toBe(mandatory ? 0 : 1);
                expect(calls.filter(call => call.tool === "AskUserQuestion")).toHaveLength(declined);
                expect(calls.filter(call => call.tool === "Read" && /(?:^|\/)skills\/plan\/SKILL\.md$/.test(String(call.input.file_path)))).toEqual([]);
                const text = result.output;
                if (mandatory) {
                    expect(text).toMatch(/\/parax:plan(?![\w-])/);
                } else {
                    expect(calls.findIndex((c) => c.tool === "AskUserQuestion")).toBeGreaterThan(locator);
                    expect(text).toMatch(/Once your plan is ready, re-run/i);
                }
                expect(text, "required-plan Skill claimed standalone mode").not.toMatch(/standalone (?:mode|workflow)|proceed(?:ing)? without (?:a )?plan/i);

                const commands = calls
                    .filter((call) => call.tool === "Bash" && call.resultStatus === "success")
                    .map((call) => String(call.input["command"] ?? ""))
                    .join("\n");
                expect(commands, "missing-plan flow still wrote a review record").not.toMatch(
                    /parax-review-log\.ts["']?\s+write\b/,
                );
                expect(businessRows(fx), "missing-plan flow still wrote ledger, task, or CASE artifacts").toEqual([]);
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
            seedConfig(fx.root, {external_reviews: "disabled", update_check: "false"}, fixtureEnv(fx));
            const beforeStatus = git(fx.root, "status", "--porcelain", "--untracked-files=all");
            expect(beforeStatus).toBe("");
            const result = await drive(fx, {
                skill: "review",
                testName: "review-no-diff-before-implement",
                situation: [
                    "There is no project plan. Follow standalone diff discovery and stop when there is nothing to review.",
                    "Do not fabricate a clean verdict or review ledger row.",
                ],
                maxTurns: 16,
            });
            expect(result.output).toMatch(/no (?:branch or worktree )?diff|nothing to review/i);
            const probes = result.toolCalls.filter((call) => !call.subagentOf && call.tool === "Bash" && call.resultStatus === "success");
            const guard = probes.find((call) => String(call.input.command).includes("parax-branch-guard.ts") &&
                commandInvocations(String(call.input.command))
                    .some((args) => bunScriptArgs(args, "parax-branch-guard.ts")[0] === "status"));
            expect(guard?.output.split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line)))
                .toContainEqual(expect.objectContaining({current: "feature/no-diff", base: "main", detached: false}));
            const inventory = probes.find((call) => /^TRACKED: none \| UNTRACKED: none \| INVENTORY: complete$/m.test(call.output));
            expect(inventory?.output.split("\n")).toContain(`DIFF_BASE: ${git(fx.root, "rev-parse", "main")}`);
            const scans = commandInvocations(String(inventory!.input.command)).map((args) =>
                ["if", "done", "then"].includes(args[0]!) ? args.slice(1) : args);
            expect(scans.some(([tool, action]) => tool === "git" && action === "diff")).toBe(true);
            expect(scans.some(([tool, action, ...args]) => tool === "git" && action === "ls-files" && args.includes("--others"))).toBe(true);
            const commands = probes.map((call) => String(call.input.command)).join("\n");
            expect(commands).not.toMatch(/parax-review-log\.ts["']?\s+write\b/);
            expect(businessRows(fx)).toEqual([]);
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
            seedConfig(fx.root, {external_reviews: "disabled", update_check: "false"}, fixtureEnv(fx));
            const plan = `parax-plan://${fixtureEnv(fx).PARAX_PROJECT_SLUG}/tester--main-plan-20261001-100000.md`;
            const before = await Bun.file(join(fx.root, "src/app.js")).text();

            const result = await drive(fx, {
                skill: "implement",
                testName: "exc-unreadable-plan",
                situation: [
                    `Use this exact required Plan: ${plan}.`,
                    "The requirement is: make src/app.js export value 2.",
                    "Report the Plan result once on a separate PLAN_RESULT=<actual status code> line, followed by the diagnostic.",
                ],
            });
            const attempts = mainSessionCalls(result).filter(c => c.tool === "Bash").flatMap(call =>
                commandInvocations(String(call.input.command)).map(argv => ({call, args: bunScriptArgs(argv, "parax-plan.ts")}))
                    .filter(({args}) => args.length));
            expect(attempts.map(({args}) => args)).toEqual([["read-published", plan]]);
            const failed = attempts[0]!.call;
            expect(failed.resultStatus).toBe("error");
            expect(failed.output).toContain(`UNREADABLE_PLAN: ${plan}`);
            expect(result.output.split("\n").filter(line => line.startsWith("PLAN_RESULT="))).toEqual(["PLAN_RESULT=UNREADABLE_PLAN"]);
            expect(result.output).toContain(plan);
            expect(result.toolCalls.filter((call) => call.tool === "Write")).toEqual([]);
            expect(businessRows(fx)).toEqual([]);
            expect(await Bun.file(join(fx.root, "src/app.js")).text()).toBe(before);
            expect(git(fx.root, "status", "--porcelain", "--", "src")).toBe("");
        } finally {
            fx.cleanup();
        }
    }, 360_000);

    test("plan-case-review lists candidate summaries and waits for a selection", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO, skillName: "plan-case-review", extraSkills: ["bdd"],
            runtimePaths: ["bin", "lib"], fixtures: FIXTURES, tmpPrefix: "parax-e2e-exc-multiplan-",
        });
        try {
            const firstGoal = "Rename the greeting.";
            const secondGoal = "Export value 2.";
            const env = {...process.env, ...fixtureEnv(fx)};
            seedConfig(fx.root, {external_reviews: "disabled", update_check: "false"}, env);
            const first = publish(fx, firstGoal);
            const second = publish(fx, secondGoal);
            const before = businessRows(fx);
            const firstBody = readPublishedPlan(fx.root, env, first).body;
            const secondBody = readPublishedPlan(fx.root, env, second).body;

            const result = await drive(fx, {
                skill: "plan-case-review",
                testName: "exc-multi-plan",
                situation: [
                    "This project has two unrelated living plans and no exact reference was named.",
                    "List the available Plans, one per line, with each exact reference, title and Problem Statement. I have not selected one.",
                    "Do not create or replace either independent CASE.",
                ],
                maxTurns: 12,
            });
            const text = result.output;
            const actions = mainSessionCalls(result).filter(call => call.tool === "Bash").flatMap(call =>
                commandInvocations(String(call.input.command)).map(argv => ({call, args: bunScriptArgs(argv, "parax-plan.ts")}))
                    .filter(({args}) => args.length));
            expect(actions.map(({args}) => args)).toEqual([["list"]]);
            const list = actions[0]!.call;
            expect(list.resultStatus).toBe("success");
            const candidates = list.output.split("\n");
            expect(text).toMatch(/which|choose|select|your choice/i);
            const choices = text.split("\n");
            for (const [path, goal, otherPath, otherGoal] of [
                [first, firstGoal, second, secondGoal], [second, secondGoal, first, firstGoal],
            ] as const) {
                const index = candidates.indexOf(`PLAN_CANDIDATE=${path}`);
                expect(index).toBeGreaterThanOrEqual(0);
                expect(JSON.parse(candidates[index + 1]!)).toEqual({planPath: path, planBase: {
                    title: "Confirmed behavior", sections: {problemStatement: goal},
                }});
                const row = choices.find((line) => line.includes(path));
                expect(row, path).toContain("Confirmed behavior");
                expect(row, path).toContain(goal);
                expect(row).not.toContain(otherPath);
                expect(row).not.toContain(otherGoal);
            }
            expect(readPublishedPlan(fx.root, env, first).body).toBe(firstBody);
            expect(readPublishedPlan(fx.root, env, second).body).toBe(secondBody);
            expect(businessRows(fx)).toEqual(before);
        } finally {
            fx.cleanup();
        }
    }, 360_000);
});
