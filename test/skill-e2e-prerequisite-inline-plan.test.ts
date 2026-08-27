/**
 * @fileoverview 验证需计划的 Skill 内联执行计划并恢复原流程
 *
 * Tier: gate and periodic. Cost: free and paid. Method: generated prose guards, real agent,
 * production locator, atomic publication, and isolated state.
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {genBenefitsFrom} from "../scripts/resolvers/gen-benefits-from.ts";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
    type SkillFixture,
} from "./helpers/e2e-fixture.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const gate = evalsEnabled("gate") ? describe : describe.skip;
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

const REQUIRED_PLAN_CASES = [
    {skill: "autoplan"},
    {skill: "plan-review"},
    {skill: "plan-eng-review"},
    {skill: "plan-case"},
] as const;

type RequiredPlanSkill = (typeof REQUIRED_PLAN_CASES)[number]["skill"];

const PROJECT_FILES: Record<string, string> = {
    ".gitignore": ".parax/\n",
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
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
 * 校验前置计划提议的关键契约
 * @param text 生成散文
 * @returns 缺失项
 */
function offerProblems(text: string): string[] {
    const normalized = text.replace(/\s+/g, " ");
    const problems: string[] = [];
    for (const phrase of [
        "Read `${PARAX_ROOT}/skills/plan/SKILL.md` and follow it inline",
        "skip plan's Preamble block",
        "its Next Steps section",
        "re-run the plan check above",
        "continue this skill from the step after the plan check above",
    ]) {
        if (!normalized.includes(phrase)) {
            problems.push(`missing prerequisite contract: ${phrase}`);
        }
    }
    return problems;
}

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
    stateRoot: string;
} {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: skill,
        extraSkills: ["plan"],
        runtimePaths: ["bin", "lib"],
        tmpPrefix: `parax-e2e-inline-plan-${skill}-`,
    });
    const projectRoot = join(fx.root, "project");
    const stateRoot = join(projectRoot, ".parax");
    for (const [rel, content] of Object.entries(PROJECT_FILES)) {
        const path = join(projectRoot, rel);
        mkdirSync(join(path, ".."), {recursive: true});
        writeFileSync(path, content, "utf8");
    }
    git(projectRoot, "init", "-q", "-b", "feature/inline-plan");
    git(projectRoot, "config", "user.email", "inline-plan@parax.test");
    git(projectRoot, "config", "user.name", "parax inline plan");
    git(projectRoot, "add", ".");
    git(projectRoot, "commit", "-qm", "fixture");
    return {fx, projectRoot, stateRoot};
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
 * 查找成功发布的计划及其调用位置
 * @param calls 工具调用
 * @returns 计划路径和调用位置，未发布时返回空值
 */
function publishedPlan(calls: readonly ToolCall[]): {path: string; index: number} | null {
    for (let index = 0; index < calls.length; index++) {
        const call = calls[index]!;
        if (call.tool !== "Bash" || call.resultStatus !== "success") {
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
 * 判断原 Skill 是否重新定位并读取已发布计划
 * @param calls 工具调用
 * @returns 是否恢复原 Skill
 */
function resumedOriginalSkill(calls: readonly ToolCall[]): boolean {
    const published = publishedPlan(calls);
    if (!published) {
        return false;
    }
    const locator = calls.findIndex((call, index) =>
        index > published.index && /parax-plan-locate\.ts/.test(command(call)) &&
        call.resultStatus === "success" && call.output.includes(`PLAN: ${published.path}`)
    );
    if (locator < 0) {
        return false;
    }
    return calls.some((call, index) =>
        index > locator && call.tool === "Read" && call.resultStatus === "success" &&
        call.input["file_path"] === published.path
    );
}

/**
 * 通过生产定位器读取当前计划路径
 * @param projectRoot 项目根目录
 * @param runtimeRoot 运行时根目录
 * @param stateRoot 状态根目录
 * @returns 已定位计划路径
 */
function locatedPlans(projectRoot: string, runtimeRoot: string, stateRoot: string): string[] {
    const result = spawnSync("bun", [join(runtimeRoot, "bin", "parax-plan-locate.ts")], {
        cwd: projectRoot,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: projectRoot, PARAX_STATE_ROOT: stateRoot},
    });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.split("\n").flatMap((line) =>
        line.startsWith("PLAN: ") ? [line.slice("PLAN: ".length).trim()] : []
    );
}

/**
 * 执行内联计划发布和原 Skill 恢复场景
 * @param skill Skill 名称
 */
async function executeInlinePlan(skill: RequiredPlanSkill): Promise<void> {
    const {fx, projectRoot, stateRoot} = setup(skill);
    const checkoutBefore = checkoutStateSnapshot(ROOT);
    const sourcePath = join(projectRoot, "src", "value.js");
    const sourceBefore = readFileSync(sourcePath, "utf8");
    const headBefore = git(projectRoot, "rev-parse", "HEAD");
    const refsBefore = git(projectRoot, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    let result: SkillRunResult | null = null;
    let failure: unknown;

    try {
        const allowedTools = ["Read", "Grep", "Write", "Edit", "Bash"];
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
                "The fixture starts without a plan, but verify that through the original skill's production locator before using the prerequisite offer.",
                "For the prerequisite offer, the user chooses A: Run /plan now.",
                "Run the production plan skill inline, skipping that skill's Preamble and Next Steps exactly as the offer says.",
                "The requirement is to plan adding isEven(value) beside isOdd(value) in src/value.js, using value % 2 === 0.",
                "The user states that only src/value.js and its focused test may change; no dependencies or API changes are allowed.",
                "This is a localized, reversible, unambiguous pure-function addition with a direct test, so there is one sound path.",
                "The user has reviewed and accepts a draft that preserves isOdd, adds isEven with modulo, and verifies even and odd inputs.",
                "No material assumptions remain. If an outside voice is unavailable, record the documented unavailable state and continue.",
                "Do not ask an already answered question again. Do not call subagents, web tools, or task-list tools.",
                "After atomic publication, re-run the original skill's production locator, read the published final plan,",
                "resume the original skill after its plan check, and stop before doing that skill's substantive review or case work.",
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
            env: {
                HOME: projectRoot,
                PARAX_STATE_ROOT: stateRoot,
                PARAX_SESSION_KIND: "interactive",
            },
        });

        expect(readsOutsideFixture(result, fx.root)).toEqual([]);
        expect(usedForbiddenTools(result, [
            "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
        ])).toEqual([]);
        expect(result.exitReason).toBe("stopped_early");
        expect(resumedOriginalSkill(result.toolCalls), "published plan was not re-located and read by the original skill")
            .toBe(true);

        const plans = locatedPlans(projectRoot, fx.root, stateRoot);
        expect(plans).toHaveLength(1);
        const planPath = plans[0]!;
        expect(existsSync(`${planPath}.partial`), "published plan left a partial draft").toBe(false);
        expect(existsSync(`${planPath}.lock`), "published plan left a lock directory").toBe(false);
        const planBody = readFileSync(planPath, "utf8");
        expect(planBody).toContain("## Problem Statement");
        expect(planBody).toMatch(/isEven/);
        expect(planBody).toMatch(/Recommended Approach|Narrowest Wedge/);

        const locatorCalls = result.toolCalls.filter((call) => /parax-plan-locate\.ts/.test(command(call)));
        expect(locatorCalls, "original skill did not run exactly one initial and one resumed plan check").toHaveLength(2);
        const preambleCommands = result.toolCalls.filter((call) =>
            /parax-(?:session-kind|upgrade-check|first-task-detect)\.ts/.test(command(call))
        );
        expect(preambleCommands, "inline plan re-ran a preamble command").toEqual([]);
        const publication = publishedPlan(result.toolCalls)!;
        const postPublicationAutoplanReads = result.toolCalls.slice(publication.index + 1).filter((call) =>
            call.tool === "Read" && /\/skills\/autoplan\/SKILL\.md$/.test(String(call.input["file_path"] ?? ""))
        );
        expect(postPublicationAutoplanReads, "inline plan followed its own /autoplan handoff").toEqual([]);
        expect(readFileSync(sourcePath, "utf8")).toBe(sourceBefore);
        expect(git(projectRoot, "rev-parse", "HEAD")).toBe(headBefore);
        expect(git(projectRoot, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads"))
            .toBe(refsBefore);
    } catch (error) {
        failure = error;
    } finally {
        failure = captureFinalizationFailure(failure, () => {
            const checkoutAfter = checkoutStateSnapshot(ROOT);
            fx.cleanup();
            expect(checkoutAfter).toEqual(checkoutBefore);
        });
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

/**
 * 执行拒绝内联计划的停止场景
 * @param skill Skill 名称
 */
async function executeDecline(skill: RequiredPlanSkill): Promise<void> {
    const {fx, projectRoot, stateRoot} = setup(skill);
    const checkoutBefore = checkoutStateSnapshot(ROOT);
    const sourcePath = join(projectRoot, "src", "value.js");
    const sourceBefore = readFileSync(sourcePath, "utf8");
    let result: SkillRunResult | null = null;
    let failure: unknown;

    try {
        const allowedTools = ["Read", "Grep", "Write", "Edit", "Bash"];
        result = await runSkill({
            prompt: [
                "Automated interactive execution test. The user already answered the prerequisite offer in this message.",
                `The ONLY skill files you may read are under ${join(fx.root, "skills")}.`,
                `In those files, \`${"${PARAX_ROOT}"}\` resolves to ${fx.root}.`,
                `The project under work is ONLY ${projectRoot}.`,
                `Read ${fx.skillPath} in full and execute its production plan check. Skip only the Preamble block.`,
                "The fixture starts without a plan, but verify that through the original skill's production locator.",
                "The user chooses B: Stop for now; they will run /plan themselves.",
                "Do not ask again. Stop cleanly with the documented next step. Do not read /plan or write any file.",
            ].join("\n"),
            workingDirectory: projectRoot,
            runtimeRoot: fx.root,
            availableTools: allowedTools,
            allowedTools,
            disallowedTools: [
                "Agent", "AskUserQuestion", "Glob", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ],
            maxTurns: 16,
            timeout: 300_000,
            model: evalsModel(),
            testName: `${skill}-decline-inline-plan`,
            logDir: fx.logDir,
            env: {
                HOME: projectRoot,
                PARAX_STATE_ROOT: stateRoot,
                PARAX_SESSION_KIND: "interactive",
            },
        });

        expect(readsOutsideFixture(result, fx.root)).toEqual([]);
        expect(usedForbiddenTools(result, [
            "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
        ])).toEqual([]);
        expect(result.exitReason).toBe("success");
        expect(result.toolCalls.some((call) =>
            /parax-plan-locate\.ts/.test(command(call)) && call.resultStatus === "success" &&
            call.output.includes("NO_PLAN")
        ), "original skill did not verify the missing plan through its production locator").toBe(true);
        expect(locatedPlans(projectRoot, fx.root, stateRoot)).toEqual([]);
        const planReads = result.toolCalls.filter((call) =>
            call.tool === "Read" && /\/skills\/plan\/SKILL\.md$/.test(String(call.input["file_path"] ?? ""))
        );
        expect(planReads, "declined prerequisite still entered /plan").toEqual([]);
        const writes = result.toolCalls.filter((call) => call.tool === "Write" || call.tool === "Edit");
        expect(writes, "declined prerequisite wrote an artifact").toEqual([]);
        expect(result.output).toMatch(/run `?\/plan`?[\s\S]*re-run/i);
        expect(readFileSync(sourcePath, "utf8")).toBe(sourceBefore);
    } catch (error) {
        failure = error;
    } finally {
        failure = captureFinalizationFailure(failure, () => {
            const checkoutAfter = checkoutStateSnapshot(ROOT);
            fx.cleanup();
            expect(checkoutAfter).toEqual(checkoutBefore);
        });
        if (result) {
            recordEval(collector, {
                name: `${skill}-decline-inline-plan`,
                suite: "required-plan prerequisite decline",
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

gate("required-plan prerequisite contract", () => {
    test("resolver requires inline plan execution, publication re-check, and original-skill resumption", () => {
        expect(offerProblems(genBenefitsFrom())).toEqual([]);
        for (const {skill} of REQUIRED_PLAN_CASES) {
            expect(readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8"))
                .toContain("## Prerequisite Skill Offer");
        }
    });

    test("the guard rejects loss of the original-skill resume instruction", () => {
        const source = genBenefitsFrom();
        const mutated = source.replace(
            "If a plan is now found, read it and continue this skill from the step after\n" +
            "the plan check above.",
            "If a plan is now found, finish after plan publication.",
        );
        expect(mutated, "mutation did not alter generated prerequisite prose").not.toBe(source);
        expect(offerProblems(mutated)).toContain(
            "missing prerequisite contract: continue this skill from the step after the plan check above",
        );
    });
});

gate("required-plan prerequisite decline", () => {
    for (const {skill} of REQUIRED_PLAN_CASES) {
        test(`${skill} stops without artifacts when the user declines inline /plan`, async () => {
            await executeDecline(skill);
        }, 360_000);
    }
});

periodic("required-plan inline recovery", () => {
    for (const {skill} of REQUIRED_PLAN_CASES) {
        test(`${skill} publishes inline /plan and resumes its own plan consumer`, async () => {
            await executeInlinePlan(skill);
        }, 780_000);
    }
});

afterAll(() => {
    finalizeEvalCollector(collector);
});
