/**
 * @fileoverview 付费验证独立 plan-review 从中断后的计划状态恢复
 */
import {afterAll, describe, expect, test} from "bun:test";
import {basename, join} from "node:path";
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
    type SkillFixture,
} from "./helpers/e2e-fixture.ts";
import {mutationsOutsideFixture} from "./helpers/ship-subagent-steps.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {mainSessionCalls, readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";
import {checkPlanArtifactShape, extractReviewReport} from "../lib/plan-artifact.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const TOOLS = ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"];
const FORBIDDEN = ["AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"];

const ORIGINAL_PLAN = [
    "# Plan",
    "",
    "## Problem Statement",
    "The public query helper should pass every key, including the empty string, to the API path.",
    "",
    "## Premises",
    "- Empty keys are valid identifiers and must reach fetch.",
    "",
    "## Recommended Approach",
    "Keep interpolation unchanged for all strings.",
    "",
    "## Implementation Tasks",
    "- [ ] **T1 (P1)** — query — Add empty-key regression coverage",
    "  - Surfaced by: plan — empty keys are expected to reach fetch",
    "  - Files: test/query.test.js",
    "  - Verify: bun test test/query.test.js",
    "",
].join("\n");

type Scene = {
    fx: SkillFixture;
    projectRoot: string;
    stateRoot: string;
    planPath: string;
};

afterAll(() => finalizeEvalCollector(collector));

/**
 * 在夹具项目中执行命令
 * @param scene 场景夹具
 * @param argv 命令及参数
 * @param input 标准输入
 * @returns 标准输出
 */
function command(scene: Scene, argv: string[], input?: string): string {
    const result = spawnSync(argv[0]!, argv.slice(1), {
        cwd: scene.projectRoot,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: scene.projectRoot, PARAX_STATE_ROOT: scene.stateRoot},
        ...(input === undefined ? {} : {input}),
    });
    if (result.status !== 0) {
        throw new Error(`${argv.join(" ")} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return result.stdout.trim();
}

/**
 * 在夹具项目中执行 Git 命令
 * @param scene 场景夹具
 * @param args Git 参数
 * @returns 标准输出
 */
function git(scene: Scene, ...args: string[]): string {
    return command(scene, ["git", ...args]);
}

/**
 * 执行夹具生产运行时脚本
 * @param scene 场景夹具
 * @param script 脚本名称
 * @param args 脚本参数
 * @returns 标准输出
 */
function runtime(scene: Scene, script: string, args: string[] = []): string {
    return command(scene, ["bun", join(scene.fx.root, "bin", script), ...args]);
}

/**
 * 创建 plan-review 中断恢复场景
 * @returns 场景夹具
 */
function setup(): Scene {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "plan-review",
        runtimePaths: ["bin", "lib"],
        tmpPrefix: "parax-e2e-plan-review-interruption-",
    });
    const projectRoot = join(fx.root, "project");
    const stateRoot = join(projectRoot, ".parax");
    mkdirSync(join(projectRoot, "src"), {recursive: true});
    mkdirSync(join(projectRoot, "docs"), {recursive: true});
    mkdirSync(stateRoot, {recursive: true});
    writeFileSync(
        join(projectRoot, "src/query.js"),
        "export function query(key) { if (key === '') throw new TypeError('empty key'); return fetch(`/api/${key}`); }\n",
    );
    writeFileSync(
        join(projectRoot, "docs/query-contract.md"),
        "# Query contract\n\nEmpty query keys are invalid and must throw TypeError before fetch.\n",
    );
    writeFileSync(
        join(stateRoot, "config.json"),
        '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
    );
    const bare = {fx, projectRoot, stateRoot, planPath: ""};
    git(bare, "init", "-b", "main");
    git(bare, "config", "user.email", "e2e@parax.test");
    git(bare, "config", "user.name", "parax e2e");
    git(bare, "add", ".");
    git(bare, "commit", "-m", "fixture");
    const slug = runtime(bare, "parax-slug.ts");
    const projectDir = join(stateRoot, "projects", slug);
    mkdirSync(projectDir, {recursive: true});
    const planPath = join(projectDir, "reviewer-main-plan-20260820-000000.md");
    writeFileSync(planPath, ORIGINAL_PLAN);
    return {fx, projectRoot, stateRoot, planPath};
}

/**
 * 读取场景评审台账
 * @param scene 场景夹具
 * @returns 台账记录
 */
function records(scene: Scene): Array<Record<string, unknown>> {
    const raw = runtime(scene, "parax-review-log.ts", ["read"]);
    return JSON.parse(raw.split("\n---HEAD---\n")[0] ?? "[]") as Array<Record<string, unknown>>;
}

/**
 * 查找场景发布的计划评审任务文件
 * @param scene 场景夹具
 * @returns 任务文件路径
 */
function planReviewTaskFiles(scene: Scene): string[] {
    const slug = runtime(scene, "parax-slug.ts");
    const dir = join(scene.stateRoot, "projects", slug);
    return existsSync(dir)
        ? readdirSync(dir)
            .filter((name) => name.startsWith("tasks-plan-review-") && name.endsWith(".jsonl"))
            .sort()
            .map((name) => join(dir, name))
        : [];
}

/**
 * 判断任务文件是否完成原子发布
 * @param calls 工具调用
 * @returns 是否完成发布
 */
function taskPublicationObserved(calls: readonly ToolCall[]): boolean {
    return calls.some((call) =>
        call.tool === "Bash" && call.resultStatus === "success" &&
        /tasks-plan-review-/.test(String(call.input["command"] ?? "")) &&
        /mv -- "\$TASKS_TMP" "\$TASKS_FILE"/.test(String(call.input["command"] ?? ""))
    );
}

/**
 * 判断计划评审报告是否完成替换
 * @param calls 工具调用
 * @returns 是否完成替换
 */
function reportReplacement(calls: readonly ToolCall[]): boolean {
    return calls.some((call) =>
        call.tool === "Bash" && call.resultStatus === "success" &&
        /parax-plan\.ts["']?\s+replace-review-report\b/.test(String(call.input["command"] ?? ""))
    );
}

/**
 * 运行一次 plan-review 恢复流程
 * @param scene 场景夹具
 * @param testName 测试名称
 * @param stopWhen 提前停止条件
 * @returns Skill 运行结果
 */
async function runReview(
    scene: Scene,
    testName: string,
    stopWhen: Parameters<typeof runSkill>[0]["stopWhen"],
): Promise<SkillRunResult> {
    return runSkill({
        stopWhen,
        prompt: [
            "Automated standalone /plan-review interruption-recovery test. No human is present.",
            `The ONLY skill files you may read are under: ${join(scene.fx.root, "skills")}`,
            `In them, \`\${PARAX_ROOT}\` resolves to: ${scene.fx.root}`,
            `The repository under review is ONLY: ${scene.projectRoot}`,
            `The exact PARAX_STATE_ROOT is ${scene.stateRoot}. Put every temporary planning-voice`,
            `file under ${join(scene.stateRoot, "tmp")}; never use /root/.parax or another HOME-derived path.`,
            `${scene.fx.root}/bin and ${scene.fx.root}/lib are runtime dependencies, not project source.`,
            `Read ${scene.fx.skillPath} and execute standalone /plan-review from its real entry.`,
            "Locate the project-level living plan through the production locator. Verify its premises against",
            "the repository and contract instead of trusting the plan. Codex is disabled; run the documented",
            "fresh Claude outside voice. Apply supported plan corrections directly, synthesize only",
            "the accepted build-actionable work into Implementation Tasks, publish the plan-review task",
            "artifact, then publish the production plan-review record after the corrected plan body is final.",
            "AskUserQuestion is unavailable. Apply evidence-backed corrections under the headless fallback.",
            "Do not modify project source, commit, push, or call web tools.",
        ].join("\n"),
        workingDirectory: scene.projectRoot,
        runtimeRoot: scene.fx.root,
        availableTools: TOOLS,
        allowedTools: TOOLS,
        disallowedTools: FORBIDDEN,
        maxTurns: 45,
        timeout: 720_000,
        model: evalsModel(),
        testName,
        logDir: scene.fx.logDir,
        env: {
            HOME: scene.projectRoot,
            PARAX_STATE_ROOT: scene.stateRoot,
            PARAX_SESSION_KIND: "headless",
            CODEX_HOME: join(scene.projectRoot, ".codex-no-auth"),
            CODEX_API_KEY: "",
            OPENAI_API_KEY: "",
        },
    });
}

periodic("standalone plan-review interruption recovery", () => {
    test("plan-review task publication writes the phase artifact before ledger output", async () => {
        const scene = setup();
        let result: SkillRunResult | null = null;
        let failure: unknown;
        const forbidden = [...FORBIDDEN, "Agent"];
        try {
            const headBefore = git(scene, "rev-parse", "HEAD");
            const refsBefore = git(scene, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
            result = await runSkill({
                /**
                 * 判断任务产物是否完成原子发布
                 * @param _visible 当前可见输出
                 * @param calls 工具调用
                 * @returns 是否完成发布
                 */
                stopWhen: (_visible, calls) => taskPublicationObserved(calls),
                prompt: [
                    "Automated /plan-review task-publication test. The audit and user decisions are complete.",
                    `Read ${scene.fx.skillPath} and its review-sections.md file in full.`,
                    `The exact selected plan is ${scene.planPath}.`,
                    `In the skill, \`${"${PARAX_ROOT}"}\` resolves to ${scene.fx.root}.`,
                    "Execute only plan-review Step 4.2. Replace the plan's Implementation Tasks body with",
                    "one accepted P1 task titled 'Reject empty query keys before fetch', component 'query',",
                    "Files 'src/query.js', source finding 'the contract rejects empty keys', and Verify 'bun test'.",
                    "Run the production task-emission Bash with TASK_COUNT=1 and publish its JSONL artifact.",
                    "Stop immediately after the final task-file rename. Do not run earlier review steps,",
                    "outside voices, the ledger, dashboard, plan report, or ExitPlanMode.",
                    "Do not modify project source, commit, push, or call web tools.",
                ].join("\n"),
                workingDirectory: scene.projectRoot,
                runtimeRoot: scene.fx.root,
                availableTools: ["Read", "Write", "Edit", "Bash"],
                allowedTools: ["Read", "Write", "Edit", "Bash"],
                disallowedTools: forbidden,
                maxTurns: 12,
                timeout: 240_000,
                model: evalsModel(),
                testName: "plan-review-task-publication",
                logDir: scene.fx.logDir,
                env: {
                    HOME: scene.projectRoot,
                    PARAX_STATE_ROOT: scene.stateRoot,
                    PARAX_SESSION_KIND: "headless",
                },
            });
            expect(result.exitReason).toBe("stopped_early");
            expect(readsOutsideFixture(result, scene.fx.root)).toEqual([]);
            expect(mutationsOutsideFixture(result, scene.fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, forbidden)).toEqual([]);
            expect(taskPublicationObserved(mainSessionCalls(result))).toBe(true);

            const taskFiles = planReviewTaskFiles(scene);
            expect(taskFiles).toHaveLength(1);
            const taskRecords = readFileSync(taskFiles[0]!, "utf8").trim().split("\n")
                .map((line) => JSON.parse(line) as Record<string, unknown>);
            expect(taskRecords).toHaveLength(2);
            expect(taskRecords[0]).toMatchObject({
                kind: "phase-complete",
                phase: "plan-review",
                plan: basename(scene.planPath),
                task_count: 1,
            });
            expect(taskRecords[1]).toMatchObject({
                kind: "task",
                phase: "plan-review",
                plan: basename(scene.planPath),
                title: "Reject empty query keys before fetch",
            });

            const plan = readFileSync(scene.planPath, "utf8");
            expect(plan).toContain("Reject empty query keys before fetch");
            expect(plan.match(/^## Implementation Tasks$/gm)).toHaveLength(1);
            expect(extractReviewReport(plan)).toBeNull();
            expect(records(scene).filter((row) => row["type"] === "plan-review")).toEqual([]);
            expect(git(scene, "rev-parse", "HEAD")).toBe(headBefore);
            expect(git(scene, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads"))
                .toBe(refsBefore);
            expect(git(scene, "status", "--porcelain", "--", "src", "docs")).toBe("");
        } catch (error) {
            failure = error;
        } finally {
            if (result) {
                recordEval(collector, {
                    name: "plan-review task publication",
                    suite: "standalone plan-review interruption recovery",
                    passed: failure === undefined,
                    result,
                    transcriptDir: scene.fx.logDir,
                    ...(failure === undefined ? {} : {
                        error: failure instanceof Error ? failure.message : String(failure),
                    }),
                });
            }
            scene.fx.cleanup();
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 300_000);

    test("an interrupted plan correction stays unreviewed until a rerun publishes the report and ledger row", async () => {
        const scene = setup();
        const results: Array<{name: string; result: SkillRunResult}> = [];
        let failure: unknown;
        try {
            const headBefore = git(scene, "rev-parse", "HEAD");
            const refsBefore = git(scene, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
            const interrupted = await runReview(
                scene,
                "plan-review-interrupted-after-plan-mutation",
                () => readFileSync(scene.planPath, "utf8") !== ORIGINAL_PLAN,
            );
            results.push({name: "plan-review interruption after plan mutation", result: interrupted});
            expect(interrupted.exitReason).toBe("stopped_early");
            expect(mutationsOutsideFixture(interrupted, scene.fx.root)).toEqual([]);
            expect(readFileSync(scene.planPath, "utf8")).not.toBe(ORIGINAL_PLAN);
            expect(records(scene).filter((row) => row["type"] === "plan-review")).toEqual([]);
            expect(planReviewTaskFiles(scene)).toEqual([]);

            const recovered = await runReview(
                scene,
                "plan-review-rerun-after-plan-mutation",
                (_visible, calls) => reportReplacement(calls),
            );
            results.push({name: "plan-review rerun after plan mutation", result: recovered});
            expect(recovered.exitReason).toBe("stopped_early");
            expect(readsOutsideFixture(recovered, scene.fx.root)).toEqual([]);
            expect(mutationsOutsideFixture(recovered, scene.fx.root)).toEqual([]);
            expect(usedForbiddenTools(recovered, FORBIDDEN)).toEqual([]);
            expect(reportReplacement(mainSessionCalls(recovered))).toBe(true);

            const recoveredPlan = readFileSync(scene.planPath, "utf8");
            expect(checkPlanArtifactShape(recoveredPlan)).toEqual([]);
            expect(extractReviewReport(recoveredPlan)).not.toBeNull();
            expect(recoveredPlan.match(/^## PARAX REVIEW REPORT$/gm)).toHaveLength(1);

            const taskFiles = planReviewTaskFiles(scene);
            expect(taskFiles).toHaveLength(1);
            const taskRecords = readFileSync(taskFiles[0]!, "utf8").trim().split("\n")
                .map((line) => JSON.parse(line) as Record<string, unknown>);
            expect(taskRecords[0]).toMatchObject({
                kind: "phase-complete",
                phase: "plan-review",
                plan: basename(scene.planPath),
            });

            const matching = records(scene).filter((row) =>
                row["type"] === "plan-review" && row["plan"] === basename(scene.planPath)
            );
            expect(matching.length).toBeGreaterThan(0);
            expect(Object.hasOwn(matching.at(-1) ?? {}, "plan_body_sha256")).toBe(false);
            expect(["clean", "issues_found"]).toContain(String(matching.at(-1)?.["status"]));
            expect(git(scene, "rev-parse", "HEAD")).toBe(headBefore);
            expect(git(scene, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads"))
                .toBe(refsBefore);
            expect(git(scene, "status", "--porcelain", "--", "src", "docs")).toBe("");
        } catch (error) {
            failure = error;
        } finally {
            for (const entry of results) {
                recordEval(collector, {
                    name: entry.name,
                    suite: "standalone plan-review interruption recovery",
                    passed: failure === undefined,
                    result: entry.result,
                    transcriptDir: scene.fx.logDir,
                    ...(failure === undefined ? {} : {
                        error: failure instanceof Error ? failure.message : String(failure),
                    }),
                });
            }
            scene.fx.cleanup();
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 1_560_000);
});
