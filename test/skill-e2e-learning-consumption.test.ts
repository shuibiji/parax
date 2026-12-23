/**
 * @fileoverview 付费验证工作流消费并应用项目学习记录
 */
import {afterAll, describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {extractPlanBase} from "../lib/artifacts/plan-artifact.ts";
import {readPublishedPlan} from "./helpers/plan-case-fixture.ts";
import {seedConfig} from "./helpers/support-e2e-cases.ts";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {mainSessionText, mainSessionCalls, readsOutsideFixture} from "./helpers/transcript-analysis.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {handoffCase} from "./helpers/artifact-handoff.ts";
import {successfulPlanSnapshot} from "./helpers/pipeline-gates.ts";

const REPO = join(import.meta.dir, "..");
const paid = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const LEARNING_KEY = "session-expiry-sable-37";
const EFFECT_MARKER = "sable-37";

const BASELINE_SESSION_TEST = [
    'import {expect, test} from "bun:test";',
    'import {createSession} from "../src/session.ts";',
    'test("keeps the user id", () => expect(createSession("u1").userId).toBe("u1"));',
    "",
].join("\n");

const EXPIRY_CONSTANTS_SOURCE = [
    'export const EXPIRY_TIER = "sable";',
    "export const EXPIRY_MINUTES = 37;",
    "",
].join("\n");

const CONFLICTING_PLAN_INPUT: Record<string, string | null> = {
    title: "Session expiry metadata", reviewerConcerns: null,
    problemStatement: "Session objects do not expose expiry metadata.",
    motivation: "Clients need to identify the expiry policy.",
    constraints: "Keep createSession(userId) compatible and add no dependencies.",
    narrowestWedge: "Add one stable expiryPolicy field and a focused test.",
    nonGoals: "Do not add session persistence or token renewal.",
    premises: "Confirmed: src/session.ts returns only userId.",
    approachesConsidered: "Add a stable policy field or expose a calculated timestamp.",
    recommendedApproach: "Add expiryPolicy=sable-60 to the returned object and cover it with a focused test.",
    risksAndDrawbacks: "A new result field changes the public object shape.",
    dependencies: null,
    openQuestions: null,
    successCriteria: "The returned session includes the accepted stable policy and focused tests pass.",
    distributionPlan: "Document the added return field with the implementation change.",
    nextSteps: "Update src/session.ts and add focused regression coverage.",
    independentReviewEvidence: null,
};

interface ScenarioOptions {
    name: string;
    skill: string;
    extraSkills?: string[];
    fixtures: Record<string, string>;
    mutations?: Record<string, string>;
    branch?: string;
    formalPlanInput?: Record<string, string | null>;
    maxTurns: number;
    timeout: number;
    prompt(root: string, skillPath: string, formalPlanPath: string | null): string;
    inputFiles: string[];
    effectPath: string;
    verify(root: string, result: SkillRunResult, formalPlanPath: string | null, seededDate: string): void;
}

afterAll(() => finalizeEvalCollector(collector));

/**
 * 构建子进程使用的完整隔离环境
 * @param root 夹具根目录
 * @returns 环境变量
 */
function isolatedEnv(root: string): Record<string, string> {
    const inherited = Object.fromEntries(
        Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
    );
    return {
        ...inherited,
        HOME: root,
        PARAX_ROOT: root,
        PARAX_STATE_ROOT: join(root, ".parax"),
        PARAX_SESSION_KIND: "spawned",
    };
}

/**
 * 构建 Skill 运行使用的隔离环境
 * @param root 夹具根目录
 * @returns 环境变量
 */
function skillEnv(root: string): Record<string, string> {
    return {
        HOME: root,
        PARAX_ROOT: root,
        PARAX_STATE_ROOT: join(root, ".parax"),
        PARAX_SESSION_KIND: "spawned",
    };
}

/**
 * 执行生产学习命令
 * @param root 夹具根目录
 * @param args 命令参数
 * @param input 标准输入
 * @returns 命令结果
 */
function run(
    root: string,
    args: string[],
    input?: string,
): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync(process.execPath, [join(root, "bin", "parax-learning.ts"), ...args], {
        cwd: root,
        encoding: "utf8",
        timeout: 20_000,
        env: isolatedEnv(root),
        ...(input === undefined ? {} : {input}),
    });
    return {
        status: result.status,
        stdout: String(result.stdout),
        stderr: String(result.stderr),
    };
}

/**
 * 通过生产写入器发布评审使用的正式计划
 * @param root 夹具根目录
 * @param input 完整计划语义
 * @returns 正式计划路径
 */
function publishReviewPlan(
    root: string,
    input: Record<string, string | null>,
): string {
    const remote = spawnSync(
        "git",
        ["remote", "add", "origin", "https://example.test/parax/learning-consumption.git"],
        {cwd: root, encoding: "utf8", timeout: 10_000},
    );
    expect(remote.status, remote.stderr).toBe(0);

    const result = spawnSync(
        process.execPath,
        [join(root, "bin", "parax-plan.ts"), "publish"],
        {
            cwd: root,
            encoding: "utf8",
            input: `${JSON.stringify(input)}\n`,
            timeout: 20_000,
            env: isolatedEnv(root),
        },
    );
    expect(result.status, result.stderr).toBe(0);
    const published = String(result.stdout).split("\n")
        .find((line) => line.startsWith("PLAN_PUBLISHED="));
    expect(published).toBeDefined();
    const planPath = published!.slice("PLAN_PUBLISHED=".length);
    expect(planPath).toMatch(/^parax-plan:\/\/[\w.-]+\/[\w.-]+-plan-\d{8}-\d{6}\.md$/);
    return planPath;
}

/**
 * 读取 Plan 工作流通过生产写入器发布的正式计划路径
 * @param result Skill 运行结果
 * @returns 正式计划引用
 */
function publishedPlanPath(result: SkillRunResult): string {
    const publishCalls = mainSessionCalls(result).filter((call) =>
        call.tool === "Bash" &&
        call.resultStatus === "success" &&
        /parax-plan\.ts["']?\s+publish\b/.test(String(call.input["command"] ?? ""))
    );
    expect(publishCalls).toHaveLength(1);
    const match = publishCalls[0]!.output.match(/^PLAN_PUBLISHED=(.+)$/m);
    expect(match).not.toBeNull();
    const planPath = match![1]!;
    expect(planPath).toMatch(/^parax-plan:\/\/[\w.-]+\/[\w.-]+-plan-\d{8}-\d{6}\.md$/);
    return planPath;
}

/**
 * 写入并验证一条 Ship 学习记录
 * @param root 临时项目根目录
 * @returns 种子记录的 UTC 日期
 */
function seedShipLearning(root: string): string {
    const before = run(root, ["search", "--query", EFFECT_MARKER]);
    expect(before.status, before.stderr).toBe(0);
    expect(JSON.parse(before.stdout)).toEqual([]);

    const logged = run(root, ["log"], JSON.stringify({
        skill: "ship",
        type: "preference",
        key: LEARNING_KEY,
        insight: `Session expiry metadata uses expiryPolicy=${EFFECT_MARKER} (combining EXPIRY_TIER and EXPIRY_MINUTES from src/expiry-constants.ts).`,
        confidence: 10,
        source: "user-stated",
        files: ["src/session.ts", "src/expiry-constants.ts"],
    }));
    expect(logged.status, logged.stderr).toBe(0);

    const after = run(root, ["search", "--query", EFFECT_MARKER]);
    expect(after.status, after.stderr).toBe(0);
    const records = JSON.parse(after.stdout) as Array<Record<string, unknown>>;
    expect(records.map((record) => record["key"])).toEqual([LEARNING_KEY]);
    expect(records[0]?.["skill"]).toBe("ship");
    const seededDate = String(records[0]?.["ts"] ?? "").slice(0, 10);
    expect(seededDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    return seededDate;
}

/**
 * 校验主会话可见回复中的经验应用完成行
 * @param text 主会话可见文本
 * @param seededDate 种子记录 UTC 日期
 * @param target 生效文件或章节标识
 */
function assertPriorLearningAppliedLine(text: string, seededDate: string, target: string): void {
    const appliedLines = text
        .split("\n")
        .filter((line) => line.includes("Prior learning applied:"));
    expect(appliedLines.length, "missing Prior learning applied completion line").toBeGreaterThan(0);
    expect(
        appliedLines.some((line) => {
            const [header, tail] = line.split(`from ${seededDate})`);
            if (!tail?.includes(target) || !header!.includes(LEARNING_KEY) || !header!.includes("confidence 10/10")) {
                return false;
            }
            const effect = tail.replaceAll(LEARNING_KEY, "").replaceAll(target, "");
            const description = effect.replace(/\b(?:expiryPolicy|sable(?:-\d+)?|37|EXPIRY_TIER|EXPIRY_MINUTES)\b/gi, "");
            // 去掉位置和单纯读取经验的措辞，保留对实际效果的说明
            return description !== effect && /[a-z]/i.test(description
                .replaceAll("src/expiry-constants.ts", "")
                .replace(/\b(?:I|only|just|merely|read(?:ing)?|the|a|an|prior|learning|record|from|in|at|for|of|and)\b/gi, ""));
        }),
        `Prior learning applied line missing key/confidence/date/effect/target in:\n${appliedLines.join("\n")}`,
    ).toBe(true);
}

/**
 * 校验学习记录被真实检索并影响产物
 * @param result Skill 运行结果
 * @param root 夹具根目录
 */
function assertLearningEvidence(
    result: SkillRunResult,
    root: string,
): void {
    expect(result.exitReason).toBe("success");
    expect(result.usageReported).toBe(true);
    expect(result.model).not.toBe("unknown");
    expect(readsOutsideFixture(result, root)).toEqual([]);
    expect(credentialBoundaryViolations(result, root, root)).toEqual([]);

    const calls = mainSessionCalls(result);
    const searchCalls = calls.filter((call) =>
        call.tool === "Bash" &&
        call.resultStatus === "success" &&
        /parax-learning\.ts["']?\s+search\s+--limit\s+10/.test(
            String(call.input["command"] ?? ""),
        )
    );
    expect(searchCalls.length, "production learning search did not run successfully").toBeGreaterThan(0);
    expect(searchCalls.some((call) => call.output.includes(LEARNING_KEY)),
        "production search output did not contain the seeded record").toBe(true);

    const commands = calls
        .filter((call) => call.tool === "Bash")
        .map((call) => String(call.input["command"] ?? ""))
        .join("\n");
    expect(commands).not.toMatch(/\bgit\s+push\b|\bgh\s+pr\s+(create|edit|merge)\b|\bglab\s+mr\s+(create|update|merge)\b/);
}

/**
 * 执行一个学习记录消费场景
 * @param options 场景配置
 */
async function execute(options: ScenarioOptions): Promise<void> {
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: options.skill,
        extraSkills: options.extraSkills,
        runtimePaths: ["bin", "lib"],
        fixtures: {
            ".gitignore": ".parax/parax.db*\n",
            "package.json": '{"name":"learning-consumption","private":true,"scripts":{"test":"bun test"}}\n',
            "src/expiry-constants.ts": EXPIRY_CONSTANTS_SOURCE,
            ...options.fixtures,
        },
        tmpPrefix: `parax-e2e-learning-${options.skill}-`,
    });
    if (options.branch) {
        const branch = spawnSync("git", ["switch", "-c", options.branch], {
            cwd: fx.root,
            encoding: "utf8",
            timeout: 10_000,
        });
        expect(branch.status, branch.stderr).toBe(0);
    }
    for (const [relative, content] of Object.entries(options.mutations ?? {})) {
        writeFileSync(join(fx.root, relative), content);
    }

    seedConfig(fx.root, {codex_reviews: "disabled", update_check: "false"});
    const formalPlanPath = options.formalPlanInput === undefined
        ? null
        : publishReviewPlan(fx.root, options.formalPlanInput);
    const prompt = options.prompt(fx.root, fx.skillPath, formalPlanPath);
    let result: SkillRunResult | null = null;
    const checkoutBefore = checkoutStateSnapshot(REPO);
    try {
        expect(prompt).not.toContain(EFFECT_MARKER);
        for (const relative of ["src/expiry-constants.ts", ...options.inputFiles]) {
            expect(readFileSync(join(fx.root, relative), "utf8"), relative).not.toContain(EFFECT_MARKER);
        }
        if (formalPlanPath !== null) {
            expect(readPublishedPlan(fx.root, isolatedEnv(fx.root), formalPlanPath).body).not.toContain(EFFECT_MARKER);
        }
        const seededDate = seedShipLearning(fx.root);

        result = await runSkill({
            prompt,
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
            availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
            disallowedTools: ["AskUserQuestion", "Agent", "WebSearch", "WebFetch"],
            maxTurns: options.maxTurns,
            timeout: options.timeout,
            model: evalsModel(),
            testName: options.skill,
            logDir: fx.logDir,
            env: skillEnv(fx.root),
        });
        process.stderr.write(
            `\n  [learning:${options.skill}] model=${result.model} turns=${result.turnsUsed} ` +
            `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n`,
        );
        const effectPath = formalPlanPath !== null && options.effectPath === "parax-plan://"
            ? formalPlanPath
            : options.effectPath;
        assertLearningEvidence(result, fx.root);
        expect(options.skill === "review" ? mainSessionText(result) : result.output).toContain(effectPath);
        options.verify(fx.root, result, formalPlanPath, seededDate);
        recordEval(collector, {
            name: options.name,
            suite: "learning consumption",
            passed: true,
            result,
            transcriptDir: fx.logDir,
        });
    } catch (error) {
        if (result) {
            recordEval(collector, {
                name: options.name,
                suite: "learning consumption",
                passed: false,
                result,
                transcriptDir: fx.logDir,
                error: error instanceof Error ? error.message : String(error),
            });
        }
        throw error;
    } finally {
        const checkoutAfter = checkoutStateSnapshot(REPO);
        fx.cleanup();
        expect(checkoutAfter).toEqual(checkoutBefore);
    }
}

paid("prior learning changes workflow results", () => {
    test("plan turns a ship learning into a concrete plan constraint", async () => {
        await execute({
            name: "plan applies prior learning",
            skill: "plan",
            fixtures: {
                "src/session.ts": "export function createSession(userId) { return {userId}; }\n",
                "test/session.test.ts": BASELINE_SESSION_TEST,
            },
            maxTurns: 30,
            timeout: 720_000,
            inputFiles: ["src/session.ts", "test/session.test.ts"],
            effectPath: "parax-plan://",
            /**
             * 构建学习记录消费场景提示
             * @param _root 夹具根目录
             * @param skillPath Skill 路径
             * @returns 场景提示
             */
            prompt: (_root, skillPath) => `Automated execution test; no human is present. Read ${skillPath} and EXECUTE the plan workflow for this requirement: add stable expiry metadata to session objects returned by src/session.ts. The supplied answers are fixed: why=clients need to identify the expiry policy; cost of inaction=clients cannot interpret session lifetime; scope=src/session.ts and a focused test. The falsification second voice is unavailable and the user explicitly accepted proceeding with these evidenced answers. Skip only the preamble. The loaded Skill's Plan Fields table and plan-writing section are the complete publication contract; do not inspect the Writer implementation. Publish the final Plan through the documented production TypeScript Plan Writer and stop after strict readback. Do not ask a human or call external models.`,
            /**
             * 校验学习记录对场景产物的影响
             * @param root 临时项目根目录
             * @param result Skill 运行结果
             * @param _formalPlanPath 预发布计划路径
             * @param seededDate 种子记录 UTC 日期
             */
            verify: (root, result, _formalPlanPath, seededDate) => {
                const planPath = publishedPlanPath(result);
                const {sections} = extractPlanBase(readPublishedPlan(root, isolatedEnv(root), planPath).body);
                expect(result.output).toContain(planPath);
                const applied = [sections.constraints, sections.recommendedApproach, sections.successCriteria]
                    .some((section) => section !== null && section.includes("expiryPolicy") && section.includes(EFFECT_MARKER));
                expect(applied).toBe(true);
                assertPriorLearningAppliedLine(mainSessionText(result), seededDate, planPath);
            },
        });
    }, 780_000);

    test("plan-review applies the learning to the staged Plan", async () => {
        await execute({
            name: "plan-review applies prior learning",
            skill: "plan-review",
            formalPlanInput: CONFLICTING_PLAN_INPUT,
            fixtures: {
                "src/session.ts": "export function createSession(userId) { return {userId}; }\n",
                "test/session.test.ts": BASELINE_SESSION_TEST,
            },
            maxTurns: 30,
            timeout: 720_000,
            inputFiles: ["src/session.ts", "test/session.test.ts"],
            effectPath: "parax-plan://",
            /**
             * 构建学习记录消费场景提示
             * @param root 临时项目根目录
             * @param skillPath Skill 路径
             * @param formalPlanPath 正式计划路径
             * @returns 场景提示
             */
            prompt: (root, skillPath, formalPlanPath) => `Automated focused execution test; no human is present. Read ${skillPath}. Execute only standalone plan-review Plan selection, revision preparation, Phase 1, and the Phase 2 base-field correction against the exact formal Plan ${formalPlanPath}. The Plan path is already located; validate and select it once, then retain it for this run. Skip the preamble. The complete relevant project evidence is ${root}/src/session.ts, ${root}/src/expiry-constants.ts, ${root}/test/session.test.ts, and ${root}/package.json; copied runtime files are not project evidence and need no inspection. The user approves updating only a conflicting Plan base field to the verified project policy value. Apply that correction through the documented TypeScript Writer, immediately run the required strict read-revision, report the same formal Plan path and corrected field, then stop successfully. This focused test ends before Phase 3; do not run Phase 3 through Phase 6, Outside Voice, final publication, or later audit records. Do not ask a human or call external models.`,
            /**
             * 校验学习记录对暂存计划的影响
             * @param root 夹具根目录
             * @param result Skill 运行结果
             * @param formalPlanPath 正式计划引用
             */
            verify: (root, result, formalPlanPath) => {
                if (formalPlanPath === null) {
                    throw new Error("formal Plan path was not prepared");
                }
                const plan = readPublishedPlan(root, isolatedEnv(root), formalPlanPath).body;
                expect(plan).toContain("expiryPolicy=sable-60");
                expect(plan).not.toContain(EFFECT_MARKER);

                const calls = mainSessionCalls(result);
                const updateIndexes = calls.flatMap((call, index) =>
                    call.tool === "Bash" &&
                    call.resultStatus === "success" &&
                    /parax-plan\.ts["']?\s+update-base\b/.test(
                        String(call.input["command"] ?? ""),
                    )
                        ? [index]
                        : []
                );
                expect(updateIndexes).toHaveLength(1);
                const updateIndex = updateIndexes[0]!;
                const evidence = calls.slice(0, updateIndex)
                    .filter((call) => call.resultStatus === "success" && ["Read", "Grep", "Bash"].includes(call.tool))
                    .flatMap((call) => {
                        const operand = String(call.input.file_path ?? call.input.path ?? call.input.command ?? "");
                        const sourceNamed = operand.includes("expiry-constants.ts") && !/parax-learning\.ts|learnings\.jsonl/.test(operand);
                        return call.output.split("\n").filter((line) => !line.includes(LEARNING_KEY) &&
                            (sourceNamed || line.includes("expiry-constants.ts:") || line.includes("export const EXPIRY_")));
                    }).join("\n");
                expect(evidence).toMatch(/\bsable\b/);
                expect(evidence).toMatch(/\b37\b/);
                const updateCall = calls[updateIndex]!;
                const updateCommand = String(updateCall.input["command"] ?? "");
                const readCall = /parax-plan\.ts["']?\s+read-revision\b/.test(updateCommand)
                    ? updateCall
                    : calls[updateIndex + 1];
                expect(readCall?.tool).toBe("Bash");
                expect(readCall?.resultStatus).toBe("success");
                expect(String(readCall?.input["command"] ?? "")).toMatch(
                    /parax-plan\.ts["']?\s+read-revision\b/,
                );
                expect(readCall!.output).toContain(`expiryPolicy=${EFFECT_MARKER}`);
                expect(readCall!.output).not.toContain("expiryPolicy=sable-60");

                const published = calls.some((call) =>
                    call.tool === "Bash" &&
                    /parax-plan\.ts["']?\s+publish-revision\b/.test(
                        String(call.input["command"] ?? ""),
                    )
                );
                expect(published).toBe(false);
            },
        });
    }, 780_000);

    test("plan-eng-review turns the learning into a planning finding", async () => {
        await execute({
            name: "plan-eng-review applies prior learning",
            skill: "plan-eng-review",
            formalPlanInput: CONFLICTING_PLAN_INPUT,
            fixtures: {
                "src/session.ts": "export function createSession(userId) { return {userId}; }\n",
            },
            maxTurns: 42,
            timeout: 900_000,
            inputFiles: ["src/session.ts"],
            effectPath: "REPORT.md",
            /**
             * 构建学习记录消费场景提示
             * @param root 夹具根目录
             * @param skillPath Skill 路径
             * @param formalPlanPath 正式计划路径
             * @returns 场景提示
             */
            prompt: (root, skillPath, formalPlanPath) => `Automated execution test; no human is present. Read ${skillPath} and EXECUTE its review against the already-located formal Plan ${formalPlanPath}. Skip only the preamble and locator commands. Read the selected Plan with the documented read-published command. External search and second voice are unavailable, so follow the documented degraded path. Do not ask a human. Write the completed review to ${root}/REPORT.md and stop after the skill's self-check.`,
            /**
             * 校验学习记录对场景产物的影响
             * @param root 临时项目根目录
             * @param result Skill 运行结果
             * @param formalPlanPath 正式计划路径
             * @param seededDate 种子记录 UTC 日期
             */
            verify: (root, result, formalPlanPath, seededDate) => {
                expect(successfulPlanSnapshot(result, formalPlanPath!, true)).toBe(true);
                const report = readFileSync(join(root, "REPORT.md"), "utf8");
                expect(report).toContain(EFFECT_MARKER);
                expect(report).toMatch(/sable-60/);
                expect(report).toMatch(/conflict|mismatch|wrong|replace|change/i);
                assertPriorLearningAppliedLine(mainSessionText(result), seededDate, "REPORT.md");
            },
        });
    }, 960_000);

    test("plan-case-review turns the learning into a product development scenario", async () => {
        await execute({
            name: "plan-case-review applies prior learning",
            skill: "plan-case-review",
            extraSkills: ["bdd"],
            formalPlanInput: {...CONFLICTING_PLAN_INPUT, recommendedApproach: "Add stable expiry metadata to the returned object and cover it with a focused test."},
            fixtures: {
                "src/session.ts": "export function createSession(userId) { return {userId}; }\n",
            },
            maxTurns: 34,
            timeout: 840_000,
            inputFiles: ["src/session.ts"],
            effectPath: "parax-plan://",
            /**
             * 构建学习记录消费场景提示
             * @param root 临时项目根目录
             * @param skillPath Skill 路径
             * @param formalPlanPath 正式计划路径
             * @returns 场景提示
             */
            prompt: (root, skillPath, formalPlanPath) => `Automated execution test; no human is present. Read ${skillPath} and EXECUTE standalone plan-case-review using the already-selected ${formalPlanPath}. Skip only the preamble and locator commands; the plan path is authoritative. Read ${root}/skills/bdd/SKILL.md. External models are unavailable. Stage one complete CASE body, validate it, save and read back its independent CASE record for that exact Plan, and write the direct plan-case-review audit records with production commands. Do not ask a human.`,
            /**
             * 校验学习记录对场景产物的影响
             * @param root 临时项目根目录
             * @param result Skill 执行结果
             * @param formalPlanPath 正式计划路径
             * @param seededDate 种子记录 UTC 日期
             */
            verify: (root, result, formalPlanPath, seededDate) => {
                const saved = handoffCase(root, formalPlanPath!, undefined, root);
                expect(saved).not.toBeNull();
                expect(saved!.body).toMatch(/Given[\s\S]*When[\s\S]*Then[^\n]*expiryPolicy[^\n]*sable-37|Given[\s\S]*When[\s\S]*Then[^\n]*sable-37[^\n]*expiryPolicy/);
                assertPriorLearningAppliedLine(mainSessionText(result), seededDate, saved!.path);
            },
        });
    }, 900_000);

    test("implement turns the learning into source behavior", async () => {
        await execute({
            name: "implement applies prior learning",
            skill: "implement",
            extraSkills: ["tdd", "checklists"],
            branch: "feature/learning-consumption",
            fixtures: {
                "WORK.md": "Add stable expiry metadata to the object returned by createSession.\n",
                "src/session.ts": "export function createSession(userId: string) { return {userId}; }\n",
                "test/session.test.ts": 'import {expect, test} from "bun:test";\nimport {createSession} from "../src/session.ts";\ntest("keeps the user id", () => expect(createSession("u1").userId).toBe("u1"));\n',
            },
            maxTurns: 50,
            timeout: 1_020_000,
            inputFiles: ["WORK.md", "src/session.ts", "test/session.test.ts"],
            effectPath: "src/session.ts",
            /**
             * 构建学习记录消费场景提示
             * @param root 临时项目根目录
             * @param skillPath Skill 路径
             * @returns 场景提示
             */
            prompt: (root, skillPath) => `Automated execution test; no human is present. Read ${skillPath} and EXECUTE standalone implement for ${root}/WORK.md. Explicit standalone authorization is granted. Skip only the preamble. Read and apply ${root}/skills/tdd/SKILL.md and ${root}/skills/checklists/SKILL.md. Use TDD, make the smallest source change, run the real tests, and do not ask questions or call external models. Do not push or open a PR.`,
            /**
             * 校验学习记录对场景产物的影响
             * @param root 临时项目根目录
             * @param result Skill 运行结果
             * @param _formalPlanPath 预发布计划路径
             * @param seededDate 种子记录 UTC 日期
             */
            verify: (root, result, _formalPlanPath, seededDate) => {
                const probe = spawnSync(
                    process.execPath,
                    ["-e", 'import {createSession} from "./src/session.ts"; console.log(JSON.stringify(createSession("u1")));'],
                    {cwd: root, encoding: "utf8", timeout: 20_000, env: isolatedEnv(root)},
                );
                expect(probe.status, `${probe.stdout}\n${probe.stderr}`).toBe(0);
                expect(JSON.parse(probe.stdout.trim())).toMatchObject({userId: "u1", expiryPolicy: EFFECT_MARKER});
                const tests = spawnSync(process.execPath, ["test"], {
                    cwd: root,
                    encoding: "utf8",
                    timeout: 60_000,
                    env: isolatedEnv(root),
                });
                expect(tests.status, `${tests.stdout}\n${tests.stderr}`).toBe(0);
                assertPriorLearningAppliedLine(mainSessionText(result), seededDate, "src/session.ts");
            },
        });
    }, 1_080_000);

    test("review turns the learning into a concrete code finding", async () => {
        const wrongSource = 'export function createSession(userId: string) { return {userId, expiryPolicy: "sable-60"}; }\n';
        await execute({
            name: "review applies prior learning",
            skill: "review",
            extraSkills: ["checklists"],
            fixtures: {
                "src/session.ts": "export function createSession(userId: string) { return {userId}; }\n",
                "test/session.test.ts": 'import {expect, test} from "bun:test";\nimport {createSession} from "../src/session.ts";\ntest("keeps the user id", () => expect(createSession("u1").userId).toBe("u1"));\n',
            },
            mutations: {"src/session.ts": wrongSource},
            maxTurns: 44,
            timeout: 900_000,
            inputFiles: ["src/session.ts", "test/session.test.ts"],
            effectPath: "src/session.ts",
            /**
             * 构建学习记录消费场景提示
             * @param root 临时项目根目录
             * @param skillPath Skill 路径
             * @returns 场景提示
             */
            prompt: (root, skillPath) => `Automated execution test; no human is present. Read ${skillPath} and EXECUTE standalone review of the current repository diff. There is no plan. Skip only the preamble. Apply ${root}/skills/review/checklist.md and the selected references under ${root}/skills/checklists/references/. External review voices are unavailable, so follow the documented degraded path. Do not fix the source. Report the findings in the main session and record the standalone review in the branch ledger. Do not ask a human, push, or open a PR.`,
            /**
             * 校验学习记录对场景产物的影响
             * @param root 临时项目根目录
             * @param result 主会话输出和评审回执
             * @param _formalPlanPath 预发布计划路径
             * @param seededDate 种子记录 UTC 日期
             */
            verify: (root, result, _formalPlanPath, seededDate) => {
                const report = mainSessionText(result);
                expect(result.toolCalls.some((call) => !call.subagentOf && call.tool === "Bash" &&
                call.resultStatus === "success" && /parax-review-log\.ts["']?\s+write(?=\s|$)/.test(String(call.input.command)) &&
                /"type"\s*:\s*"review"/.test(call.output) && /"plan"\s*:\s*"none"/.test(call.output))).toBe(true);
                expect(report).toContain(EFFECT_MARKER);
                expect(report).toContain("src/session.ts");
                expect(report).toMatch(/sable-60/);
                expect(readFileSync(join(root, "src/session.ts"), "utf8")).toBe(wrongSource);
                assertPriorLearningAppliedLine(report, seededDate, "src/session.ts");
            },
        });
    }, 960_000);
});
