/**
 * @fileoverview 验证需计划的 Skill 内联执行计划并恢复原流程
 */
import {afterAll, describe, expect, test} from "bun:test";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {readStoredPlan} from "../lib/services/plan.ts";
import {
    configurePlanning,
    publishedPlans,
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
    type SkillFixture,
} from "./helpers/e2e-fixture.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

const REQUIRED_PLAN_CASES = [
    {skill: "autoplan"},
    {skill: "plan-eng-review"},
    {skill: "plan-case-review"},
] as const;

type RequiredPlanSkill = (typeof REQUIRED_PLAN_CASES)[number]["skill"];

const PROJECT_FILES: Record<string, string> = {
    ".gitignore": ".parax/\n",
    "src/value.js": "export function isOdd(value) { return value % 2 !== 0; }\n",
    "test/value.test.js": [
        'import {expect, test} from "bun:test";',
        'import {isOdd} from "../src/value.js";',
        'test("detects odd values", () => expect(isOdd(3)).toBe(true));',
        "",
    ].join("\n"),
    "package.json": '{"name":"inline-plan-fixture","private":true,"scripts":{"test":"bun test"}}\n',
};

/**
 * 在夹具仓库运行 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 创建需要前置计划的 Skill 夹具
 * @param skill Skill 名称
 * @returns Skill 夹具及项目状态目录
 */
function setup(skill: RequiredPlanSkill): {
    fx: SkillFixture;
    projectRoot: string;
    env: Record<string, string>;
} {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: skill,
        extraSkills: ["plan"],
        runtimePaths: ["bin", "lib"],
        tmpPrefix: `parax-e2e-inline-plan-${skill}-`,
    });
    try {
        const projectRoot = join(fx.root, "project");
        const stateRoot = join(projectRoot, ".parax");
        mkdirSync(projectRoot, {recursive: true});
        for (const [rel, content] of Object.entries(PROJECT_FILES)) {
            const path = join(projectRoot, rel);
            mkdirSync(join(path, ".."), {recursive: true});
            writeFileSync(path, content, "utf8");
        }
        git(projectRoot, "init", "-q", "-b", "feature/inline-plan");
        git(projectRoot, "config", "user.email", "inline-plan@parax.test");
        git(projectRoot, "config", "user.name", "parax inline plan");
        git(projectRoot, "add", "--", ...Object.keys(PROJECT_FILES));
        git(projectRoot, "commit", "-qm", "fixture");
        const env = {HOME: projectRoot, PARAX_STATE_ROOT: stateRoot, PARAX_PROJECT_SLUG: "", PARAX_SESSION_KIND: "interactive"};
        configurePlanning(stateRoot, "disabled");
        return {fx, projectRoot, env};
    } catch (error) {
        fx.cleanup();
        throw error;
    }
}

/**
 * 提取 Bash 工具调用的命令文本
 * @param call 工具调用
 * @returns 命令文本
 */
function command(call: ToolCall): string {
    return call.tool === "Bash" ? String(call.input["command"] ?? "") : "";
}

/**
 * 提取主会话实际执行的计划操作
 * @param call 工具调用
 */
function actions(call: ToolCall) {
    return call.subagentOf || call.tool !== "Bash" ? [] : commandInvocations(command(call)).flatMap(argv => bunScriptArgs(argv, "parax-plan.ts").slice(0, 1));
}

/**
 * 查找成功发布的计划及其调用位置
 * @param calls 工具调用
 * @returns 计划路径和调用位置，未发布时返回空值
 */
function publishedPlan(calls: readonly ToolCall[]): {path: string; index: number} | null {
    for (let index = 0; index < calls.length; index++) {
        const call = calls[index]!;
        if (call.resultStatus !== "success" || !actions(call).includes("publish")) {
            continue;
        }
        const match = /^PLAN_PUBLISHED=(.+)$/m.exec(call.output);
        if (match?.[1]) {
            return {path: match[1].trim(), index};
        }
    }
    return null;
}

/**
 * 判断原 Skill 是否使用同一个计划路径恢复
 * @param calls 工具调用
 * @returns 是否恢复原 Skill
 */
function resumedOriginalSkill(calls: readonly ToolCall[]): boolean {
    const published = publishedPlan(calls);
    if (!published) {
        return false;
    }
    const receipt = calls[published.index]!.output.match(/^PLAN_SNAPSHOT=(.+)$/m)?.[1];
    if (!receipt) {
        return false;
    }
    let snapshot: {body: string};
    try {
        snapshot = JSON.parse(receipt);
    } catch {
        return false;
    }
    let read = false;
    for (const call of calls.slice(published.index)) {
        if (call.resultStatus !== "success") {
            continue;
        }
        const ops = actions(call);
        for (const line of call.output.split("\n")) {
            if (ops.includes("read-published") && line.startsWith('{"planPath":')) {
                try {
                    const current = JSON.parse(line);
                    read = current.planPath === published.path && current.body === snapshot.body;
                } catch {
                    continue;
                }
            }
            if (read && ops.includes("prepare-revision") && line === `PLAN_FILE=${published.path}` && /^PLAN_TEMP=\S.*$/m.test(call.output)) {
                return true;
            }
        }
    }
    return false;
}

/**
 * 执行内联计划发布和原 Skill 恢复场景
 * @param skill Skill 名称
 */
async function executeInlinePlan(skill: RequiredPlanSkill): Promise<void> {
    const {fx, projectRoot, env} = setup(skill);
    let result: SkillRunResult | null = null;
    let failure: unknown;
    try {
        const sourcePath = join(projectRoot, "src", "value.js");
        const sourceBefore = readFileSync(sourcePath, "utf8");
        const headBefore = git(projectRoot, "rev-parse", "HEAD");
        const refsBefore = git(projectRoot, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
        const allowedTools = ["Read", "Grep", "Bash"];
        result = await runSkill({
            /**
             * 判断原 Skill 是否已恢复
             * @param _visible 当前可见输出
             * @param calls 工具调用
             * @returns 是否完成恢复
             */
            stopWhen: (_visible, calls) => resumedOriginalSkill(calls),
            prompt: [
                "Automated interactive execution test. Every user decision needed below is already answered in this message.",
                `The ONLY skill files you may read are under ${join(fx.root, "skills")}.`,
                `In those files, \`${"${PARAX_ROOT}"}\` resolves to ${fx.root}.`,
                `The project under work is ONLY ${projectRoot}.`,
                `${fx.root}/bin, ${fx.root}/lib, and ${fx.root}/skills are runtime dependencies, not project source.`,
                `Read ${fx.skillPath} in full and execute it from its plan check. Skip only its Preamble block.`,
                "The fixture starts without a Plan, but verify that through the original skill's production selection before using the prerequisite offer.",
                "For the prerequisite offer, the user chooses A: Run /parax:plan now.",
                "Run the production plan skill inline, skipping that skill's Preamble and Phase 6: Handoff exactly as the offer says.",
                "The requirement is to plan adding isEven(value) beside isOdd(value) in src/value.js.",
                "The user confirms that only src/value.js and its focused test may change; isOdd behavior,",
                "dependencies, and the public API must remain unchanged. Completion means even, odd, and zero inputs pass.",
                "The confirmed premise is that src/value.js is the only parity implementation in this fixture.",
                "The compared approaches are adding one pure isEven function or refactoring both exports around",
                "a shared parity helper. The user selects the smaller pure-function approach with value % 2 === 0.",
                "The user has reviewed the complete Plan draft and chooses Accept.",
                "No material assumptions remain. Optional external research and independent review are declined.",
                "Do not ask an already answered question again. Do not call subagents, web tools, or task-list tools.",
                "Stop once the original workflow resumes, before substantive review or CASE work.",
            ].join("\n"),
            workingDirectory: projectRoot,
            runtimeRoot: fx.root,
            availableTools: allowedTools,
            allowedTools,
            disallowedTools: [
                "Agent", "AskUserQuestion", "Glob", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ],
            maxTurns: 64,
            timeout: 720_000,
            model: evalsModel(),
            testName: `${skill}-inline-plan-resume`,
            logDir: fx.logDir,
            env,
        });

        expect(readsOutsideFixture(result, fx.root)).toEqual([]);
        expect(usedForbiddenTools(result, [
            "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
        ])).toEqual([]);
        expect(result.exitReason).toBe("stopped_early");
        expect(resumedOriginalSkill(result.toolCalls), "the original skill did not resume with the carried exact reference")
            .toBe(true);

        const publication = publishedPlan(result.toolCalls)!;
        const planPath = publication.path;
        expect(publishedPlans(projectRoot)).toEqual([planPath]);
        const {body: planBody, planBase} = readStoredPlan(env.PARAX_STATE_ROOT!, planPath);
        expect(planBody).toContain("## Problem Statement");
        expect(planBody).toMatch(/isEven/);
        expect(planBody).toContain("## Recommended Approach");
        const fields = planBase.sections;
        expect(fields.recommendedApproach).toMatch(/isEven/);
        expect(fields.recommendedApproach).toMatch(/value\s*%\s*2\s*===\s*0/);
        expect(planBody).toMatch(/isOdd/);
        expect(planBody).toMatch(/src\/value\.js/);
        const criteria = fields.successCriteria?.replace(/%\s*2\s*={2,3}\s*0\b/g, "");
        for (const input of [/\beven\b/i, /\bodd\b/i, /\bzero\b|\b0\b/i]) {
            expect(criteria).toMatch(input);
        }
        const reads = result.toolCalls.slice(0, publication.index).filter(call => !call.subagentOf && call.tool === "Read" && call.resultStatus === "success");
        for (const file of [fx.skillPath, join(fx.root, "skills/plan/SKILL.md"), join(fx.root, "skills/plan/sections/plan-writing.md")]) {
            expect(reads.some(call => call.input.file_path === file), file).toBe(true);
        }

        const selectionCalls = result.toolCalls.slice(0, publication.index).filter((call) => (
            call.tool === "Bash"
            && call.resultStatus === "success"
            && call.output.split("\n").includes("NO_PLAN")
            && actions(call).includes("select-default")
        ));
        expect(selectionCalls, "original skill did not run its production no-Plan selection")
            .toHaveLength(1);
        const planActions = result.toolCalls.slice(publication.index).flatMap(actions);
        const published = planActions.indexOf("publish");
        expect(published).toBeGreaterThanOrEqual(0);
        expect(planActions.slice(published + 1)).not.toContain("list");
        expect(planActions.slice(published + 1)).not.toContain("select-default");
        const preambleCommands = result.toolCalls.filter((call) =>
            /parax-(?:preamble-start|upgrade-check)\.ts/.test(command(call))
        );
        expect(preambleCommands, "inline plan re-ran a preamble command").toEqual([]);
        const postPublicationAutoplanReads = result.toolCalls.slice(publication.index + 1).filter((call) =>
            call.tool === "Read" && call.input.file_path !== fx.skillPath && /\/skills\/autoplan\/SKILL\.md$/.test(String(call.input["file_path"] ?? ""))
        );
        expect(postPublicationAutoplanReads, "inline plan followed its own /autoplan handoff").toEqual([]);
        expect(readFileSync(sourcePath, "utf8")).toBe(sourceBefore);
        expect(git(projectRoot, "rev-parse", "HEAD")).toBe(headBefore);
        expect(git(projectRoot, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads"))
            .toBe(refsBefore);
    } catch (error) {
        failure = error;
    } finally {
        failure = captureFinalizationFailure(failure, fx.cleanup);
        if (result) {
            recordEval(collector, {
                name: `${skill}-inline-plan-resume`,
                suite: "required-plan inline recovery",
                passed: failure === undefined,
                result,
                transcriptDir: fx.logDir,
                ...(failure === undefined ? {} : {
                    error: failure instanceof Error ? failure.message : String(failure),
                }),
            });
        }
    }
    if (failure !== undefined) {
        throw failure;
    }
}

periodic("required-plan inline recovery", () => {
    for (const {skill} of REQUIRED_PLAN_CASES) {
        test(`${skill} publishes inline /parax:plan and resumes its own plan consumer`, async () => {
            await executeInlinePlan(skill);
        }, 780_000);
    }
});

afterAll(() => {
    finalizeEvalCollector(collector);
});
