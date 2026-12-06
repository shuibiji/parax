/**
 * @fileoverview 验证需计划的 Skill 内联执行计划并恢复原流程
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {execFileSync, spawnSync} from "node:child_process";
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
    ".parax/config.json": '{"codex_reviews":"disabled","update_check":"false"}\n',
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
    projectDir: string;
    env: Record<string, string>;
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
    mkdirSync(projectRoot, {recursive: true});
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
    const env = {HOME: projectRoot, PARAX_STATE_ROOT: stateRoot, PARAX_PROJECT_SLUG: "", PARAX_SESSION_KIND: "interactive"};
    const slug = execFileSync(process.execPath, [join(fx.root, "bin/parax-slug.ts")], {
        cwd: projectRoot, env: {...process.env, ...env}, encoding: "utf8",
    }).trim();
    const projectDir = join(stateRoot, "projects", slug);
    mkdirSync(projectDir, {recursive: true});
    return {fx, projectRoot, projectDir, env: {...env, SLUG: slug}};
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
        if (call.resultStatus !== "success" || !/\spublish\b/.test(command(call))) {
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
    const readIndex = calls.findIndex((call, index) => {
        if (index <= published.index || call.resultStatus !== "success" || !command(call).includes("read-published")) {
            return false;
        }
        try {
            return JSON.parse(call.output).planPath === published.path;
        } catch {
            return false;
        }
    });
    return readIndex >= 0 && calls.slice(readIndex + 1).some((call) =>
        call.resultStatus === "success" && command(call).includes("prepare-revision") &&
        call.output.split("\n").includes(`PLAN_FILE=${published.path}`) && /^PLAN_TEMP=\S.*$/m.test(call.output)
    );
}

/**
 * 执行内联计划发布和原 Skill 恢复场景
 * @param skill Skill 名称
 */
async function executeInlinePlan(skill: RequiredPlanSkill): Promise<void> {
    const {fx, projectRoot, projectDir, env} = setup(skill);
    const sourcePath = join(projectRoot, "src", "value.js");
    const sourceBefore = readFileSync(sourcePath, "utf8");
    const headBefore = git(projectRoot, "rev-parse", "HEAD");
    const refsBefore = git(projectRoot, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    let result: SkillRunResult | null = null;
    let failure: unknown;

    try {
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
                "In that selection call, print PLAN_DIR=$PLAN_DIR so the checked directory is visible.",
                "For the prerequisite offer, the user chooses A: Run /plan now.",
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
                "After publication, run the original skill's exact-path readback and prepare-revision blocks in order,",
                "showing each block's result in a separate Bash call. Stop before substantive review or CASE work.",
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
        expect(resumedOriginalSkill(result.toolCalls), "published Plan path was not carried into the original skill")
            .toBe(true);

        const publication = publishedPlan(result.toolCalls)!;
        const planPath = publication.path;
        expect(Array.from(new Bun.Glob("*-plan-*.md").scanSync({cwd: join(planPath, "..")})))
            .toHaveLength(1);
        expect(existsSync(`${planPath}.partial`), "published Plan left a partial draft").toBe(false);
        expect(existsSync(`${planPath}.lock`), "published Plan left a lock directory").toBe(false);
        const planBody = readFileSync(planPath, "utf8");
        expect(planBody).toContain("## Problem Statement");
        expect(planBody).toMatch(/isEven/);
        expect(planBody).toContain("## Narrowest Wedge");
        expect(planBody).toContain("## Recommended Approach");

        const semanticWrites = result.toolCalls.filter((call) => call.tool === "Write");
        expect(semanticWrites, "inline Plan wrote accepted semantics through a file")
            .toEqual([]);

        const selectionCalls = result.toolCalls.slice(0, publication.index).filter((call) => (
            call.tool === "Bash"
            && call.resultStatus === "success"
            && call.output.split("\n").includes("NO_PLAN")
            && call.output.split("\n").includes(`PLAN_DIR=${projectDir}`)
            && command(call).includes("parax-slug.ts")
        ));
        expect(selectionCalls, "original skill did not run its production no-Plan selection")
            .toHaveLength(1);
        const postPublicationScans = result.toolCalls.slice(publication.index + 1).filter((call) => (
            command(call).includes("PARAX_PLAN_DEFAULT_SELECTION_BEGIN")
            || (call.tool === "Bash" && /^(?:PLAN_SELECTED=|NO_PLAN$)/m.test(call.output))
        ));
        expect(postPublicationScans, "original skill rescanned after Plan publication").toEqual([]);
        const preambleCommands = result.toolCalls.filter((call) =>
            /parax-(?:preamble-start|upgrade-check)\.ts/.test(command(call))
        );
        expect(preambleCommands, "inline plan re-ran a preamble command").toEqual([]);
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
        test(`${skill} publishes inline /plan and resumes its own plan consumer`, async () => {
            await executeInlinePlan(skill);
        }, 780_000);
    }
});

afterAll(() => {
    finalizeEvalCollector(collector);
});
