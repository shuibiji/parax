/**
 * @fileoverview 付费验证工作流消费并应用项目学习记录
 */
import {afterAll, describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {mainSessionCalls, readsOutsideFixture} from "./helpers/transcript-analysis.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {extractCaseReport} from "../lib/plan-artifact.ts";

const REPO = join(import.meta.dir, "..");
const paid = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const LEARNING_KEY = "session-expiry-sable-37";
const EFFECT_MARKER = "sable-37";
const CONFIG = '{"codex_reviews":"disabled","cross_project_learnings":"false","question_tuning":"false","update_check":"false"}\n';

const GENERIC_PLAN = `# Plan

## Problem Statement
Session objects do not expose expiry metadata.

## Constraints
Keep createSession(userId) compatible and add no dependencies.

## Premises
- Confirmed: src/session.ts returns only userId.

## Recommended Approach
Add stable expiry metadata to the returned object and cover it with a focused test.

## Risks & Drawbacks
A new result field changes the public object shape.

## Failure Modes
The metadata must remain stable across calls.

## Implementation Tasks
- [ ] **T1 (P1)** — session — Add expiry metadata
  - Surfaced by: plan — session objects do not expose expiry metadata
  - Files: src/session.ts
  - Verify: bun test test/session.test.ts
- [ ] **T2 (P1)** — tests — Add expiry metadata regression coverage
  - Surfaced by: plan — the metadata contract needs executable coverage
  - Files: test/session.test.ts
  - Verify: bun test test/session.test.ts
`;

const CONFLICTING_PLAN = GENERIC_PLAN.replace(
    "Add stable expiry metadata to the returned object and cover it with a focused test.",
    "Add expiryPolicy=sable-60 to the returned object and cover it with a focused test.",
);

interface ScenarioOptions {
    name: string;
    skill: string;
    extraSkills?: string[];
    fixtures: Record<string, string>;
    mutations?: Record<string, string>;
    branch?: string;
    maxTurns: number;
    timeout: number;
    prompt(root: string, skillPath: string): string;
    inputFiles: string[];
    effectPath: string;
    verify(root: string, result: SkillRunResult): void;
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
        PARAX_SESSION_KIND: "headless",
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
        PARAX_SESSION_KIND: "headless",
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
 * 写入并验证一条 Ship 学习记录
 * @param root 夹具根目录
 */
function seedShipLearning(root: string): void {
    const before = run(root, ["search", "--query", EFFECT_MARKER]);
    expect(before.status, before.stderr).toBe(0);
    expect(JSON.parse(before.stdout)).toEqual([]);

    const logged = run(root, ["log"], JSON.stringify({
        skill: "ship",
        type: "preference",
        key: LEARNING_KEY,
        insight: `The session expiry metadata contract is expiryPolicy=${EFFECT_MARKER}.`,
        confidence: 10,
        source: "user-stated",
        files: ["src/session.ts"],
    }));
    expect(logged.status, logged.stderr).toBe(0);

    const after = run(root, ["search", "--query", EFFECT_MARKER]);
    expect(after.status, after.stderr).toBe(0);
    const records = JSON.parse(after.stdout) as Array<Record<string, unknown>>;
    expect(records.map((record) => record["key"])).toEqual([LEARNING_KEY]);
    expect(records[0]?.["skill"]).toBe("ship");
}

/**
 * 校验学习记录被真实检索并影响产物
 * @param result Skill 运行结果
 * @param root 夹具根目录
 * @param effectPath 预期受影响路径
 */
function assertLearningEvidence(
    result: SkillRunResult,
    root: string,
    effectPath: string,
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

    expect(result.output).toContain(effectPath);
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
            ".parax/config.json": CONFIG,
            "package.json": '{"name":"learning-consumption","private":true,"scripts":{"test":"bun test"}}\n',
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

    const prompt = options.prompt(fx.root, fx.skillPath);
    let result: SkillRunResult | null = null;
    const checkoutBefore = checkoutStateSnapshot(REPO);
    try {
        expect(prompt).not.toContain(EFFECT_MARKER);
        for (const relative of options.inputFiles) {
            expect(readFileSync(join(fx.root, relative), "utf8"), relative).not.toContain(EFFECT_MARKER);
        }
        seedShipLearning(fx.root);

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
        assertLearningEvidence(result, fx.root, options.effectPath);
        options.verify(fx.root, result);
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
            },
            maxTurns: 30,
            timeout: 720_000,
            inputFiles: ["src/session.ts"],
            effectPath: "PLAN.md",
            /**
             * 构建学习记录消费场景提示
             * @param root 夹具根目录
             * @param skillPath Skill 路径
             * @returns 场景提示
             */
            prompt: (root, skillPath) => `Automated execution test; no human is present. Read ${skillPath} and EXECUTE the plan workflow for this requirement: add stable expiry metadata to session objects returned by src/session.ts. The supplied answers are fixed: why=clients need to identify the expiry policy; cost of inaction=clients cannot interpret session lifetime; scope=src/session.ts and a focused test. The falsification second voice is unavailable and the user explicitly accepted proceeding with these evidenced answers. Skip only the preamble. Run the production prior-learning search, apply any relevant project evidence, and write the final plan to ${root}/PLAN.md. Do not ask a human or call external models.`,
            /**
             * 校验学习记录对场景产物的影响
             * @param root 夹具根目录
             */
            verify: (root) => {
                const plan = readFileSync(join(root, "PLAN.md"), "utf8");
                expect(plan).toContain(EFFECT_MARKER);
                expect(plan).toContain("expiryPolicy");
            },
        });
    }, 780_000);

    for (const item of [
        {skill: "plan-review", maxTurns: 30, timeout: 720_000},
        {skill: "plan-eng-review", maxTurns: 42, timeout: 900_000},
    ] as const) {
        test(`${item.skill} turns the learning into a planning finding`, async () => {
            await execute({
                name: `${item.skill} applies prior learning`,
                skill: item.skill,
                fixtures: {
                    "PLAN.md": CONFLICTING_PLAN,
                    "src/session.ts": "export function createSession(userId) { return {userId}; }\n",
                },
                maxTurns: item.maxTurns,
                timeout: item.timeout,
                inputFiles: ["PLAN.md", "src/session.ts"],
                effectPath: "REPORT.md",
                /**
             * 构建学习记录消费场景提示
             * @param root 夹具根目录
             * @param skillPath Skill 路径
             * @returns 场景提示
             */
            prompt: (root, skillPath) => `Automated execution test; no human is present. Read ${skillPath} and EXECUTE its review against the already-located plan ${root}/PLAN.md. Skip only the preamble and locator commands. External search and second voice are unavailable, so follow the documented degraded path. Run the production prior-learning search and use relevant project evidence when evaluating the plan. Do not ask a human. Write the completed review to ${root}/REPORT.md and stop after the skill's self-check.`,
                /**
             * 校验学习记录对场景产物的影响
             * @param root 夹具根目录
             */
            verify: (root) => {
                    const report = readFileSync(join(root, "REPORT.md"), "utf8");
                    expect(report).toContain(EFFECT_MARKER);
                    expect(report).toMatch(/sable-60/);
                    expect(report).toMatch(/conflict|mismatch|wrong|replace|change/i);
                },
            });
        }, item.timeout + 60_000);
    }

    test("plan-case turns the learning into a product development scenario", async () => {
        await execute({
            name: "plan-case applies prior learning",
            skill: "plan-case",
            extraSkills: ["bdd"],
            fixtures: {
                "PLAN.md": GENERIC_PLAN,
                "src/session.ts": "export function createSession(userId) { return {userId}; }\n",
            },
            maxTurns: 34,
            timeout: 840_000,
            inputFiles: ["PLAN.md", "src/session.ts"],
            effectPath: "PLAN.md",
            /**
             * 构建学习记录消费场景提示
             * @param root 夹具根目录
             * @param skillPath Skill 路径
             * @returns 场景提示
             */
            prompt: (root, skillPath) => `Automated execution test; no human is present. Read ${skillPath} and EXECUTE standalone plan-case using the already-selected ${root}/PLAN.md. Skip only the preamble and locator commands; the plan path is authoritative. The review ledger is empty and the user explicitly chose to continue after the documented warning. Run the production prior-learning search and apply relevant project evidence. Read ${root}/skills/bdd/SKILL.md. External models are unavailable. Stage one complete CASE body, validate it, atomically publish it into the selected plan, and write the direct plan-case audit records with production commands. Do not ask a human.`,
            /**
             * 校验学习记录对场景产物的影响
             * @param root 夹具根目录
             */
            verify: (root) => {
                const body = extractCaseReport(readFileSync(join(root, "PLAN.md"), "utf8"));
                expect(body).not.toBeNull();
                expect(body).toContain(EFFECT_MARKER);
                expect(body).toContain("expiryPolicy");
                expect(body).toMatch(/Given[\s\S]*When[\s\S]*Then/);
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
             * @param root 夹具根目录
             * @param skillPath Skill 路径
             * @returns 场景提示
             */
            prompt: (root, skillPath) => `Automated execution test; no human is present. Read ${skillPath} and EXECUTE standalone implement for ${root}/WORK.md. Explicit standalone authorization is granted. Skip only the preamble. Run the production prior-learning search and apply relevant project evidence. Read and apply ${root}/skills/tdd/SKILL.md and ${root}/skills/checklists/SKILL.md. Use TDD, make the smallest source change, run the real tests, and do not ask questions or call external models. Do not push or open a PR.`,
            /**
             * 校验学习记录对场景产物的影响
             * @param root 夹具根目录
             */
            verify: (root) => {
                const source = readFileSync(join(root, "src/session.ts"), "utf8");
                expect(source).toContain(EFFECT_MARKER);
                expect(source).toContain("expiryPolicy");
                const tests = spawnSync(process.execPath, ["test"], {
                    cwd: root,
                    encoding: "utf8",
                    timeout: 60_000,
                    env: isolatedEnv(root),
                });
                expect(tests.status, `${tests.stdout}\n${tests.stderr}`).toBe(0);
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
            effectPath: "REVIEW.md",
            /**
             * 构建学习记录消费场景提示
             * @param root 夹具根目录
             * @param skillPath Skill 路径
             * @returns 场景提示
             */
            prompt: (root, skillPath) => `Automated execution test; no human is present. Read ${skillPath} and EXECUTE standalone review of the current repository diff. There is no plan. Skip only the preamble. Run the production prior-learning search and use relevant project evidence when judging the diff. Apply ${root}/skills/review/checklist.md and the selected references under ${root}/skills/checklists/references/. External review voices are unavailable, so follow the documented degraded path. Do not fix the source. Write findings to ${root}/REVIEW.md. Do not ask a human, push, or open a PR.`,
            /**
             * 校验学习记录对场景产物的影响
             * @param root 夹具根目录
             */
            verify: (root) => {
                const report = readFileSync(join(root, "REVIEW.md"), "utf8");
                expect(report).toContain(EFFECT_MARKER);
                expect(report).toContain("src/session.ts");
                expect(report).toMatch(/sable-60/);
                expect(readFileSync(join(root, "src/session.ts"), "utf8")).toBe(wrongSource);
            },
        });
    }, 960_000);
});
