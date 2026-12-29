/**
 * @fileoverview 付费验证工作流消费并应用项目学习记录
 */
import {afterAll, describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";
import {extractPlanBase} from "../lib/services/plan.ts";
import {parseLearningArgv} from "../bin/parax-learning.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {continueCapturedSession} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {readPublishedPlan} from "./helpers/plan-case-fixture.ts";
import {
    seedConfig, createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {mainSessionText, mainSessionBlocks, mainSessionCalls, orderedTddCycleEvidence, readsOutsideFixture} from "./helpers/transcript-analysis.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {caseReceipt, caseSavedAndRead} from "./helpers/artifact-handoff.ts";
import {storedCase} from "./helpers/case-review-fixture.ts";
import {successfulPlanSnapshot} from "./helpers/pipeline-gates.ts";

const REPO = join(import.meta.dir, "..");
const paid = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const LEARNING_KEY = "session-expiry-sable-37";
const EFFECT_MARKER = "sable-37";
const FINDING_BOUNDARY = /\n\s*\n|\n(?=#{1,6} |\d+[.)] |[-*] |\s*\[(?:P\d+|[A-Z]+)\])/i;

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
    verify(root: string, result: SkillRunResult, formalPlanPath: string | null, seededDate: string, reviewCalls: ToolCall[]): void;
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
    delete inherited.PARAX_PROJECT_SLUG;
    return {
        ...inherited,
        HOME: root,
        PARAX_ROOT: root,
        TMPDIR: root,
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
        TMPDIR: root,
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
 * 按调用顺序提取主会话传给指定脚本的参数
 * @param call 主会话工具调用
 * @param script 脚本文件名
 */
function actions(call: ToolCall, script: string): string[][] {
    if (call.tool !== "Bash" || !String(call.input.command).includes(script)) {
        return [];
    }
    return commandInvocations(String(call.input.command)).map(argv => bunScriptArgs(argv, script)).filter(args => args.length);
}

/**
 * 从混合命令输出中读取独立的 JSON 回执
 * @param output 命令输出
 */
function receipts(output: string) {
    return output.split("\n").flatMap(line => {
        try {
            return [JSON.parse(line)];
        } catch {
            return [];
        }
    });
}

/**
 * 核对同一次写入返回的正式引用与快照
 * @param result 发布会话结果
 * @param root 夹具根目录
 */
function publishedPlan(result: SkillRunResult, root: string) {
    const publications = mainSessionCalls(result).filter(call => call.resultStatus === "success" &&
        actions(call, "parax-plan.ts").some(([action]) => action === "publish"));
    expect(publications).toHaveLength(1);
    const match = publications[0]!.output.match(/^PLAN_PUBLISHED=(.+)\nPLAN_SNAPSHOT=(\{.+\})$/m);
    expect(match).not.toBeNull();
    const planPath = match![1]!;
    expect(planPath).toMatch(/^parax-plan:\/\/[\w.-]+\/[\w.-]+-plan-\d{8}-\d{6}\.md$/);
    const saved = readPublishedPlan(root, isolatedEnv(root), planPath);
    expect(JSON.parse(match![2]!)).toEqual(saved);
    return saved;
}

/**
 * 提取主会话直接写入的评审记录
 * @param result 评审运行结果
 */
function reviewRecords(result: SkillRunResult): Record<string, unknown>[] {
    return mainSessionCalls(result).filter(call => call.resultStatus === "success" &&
        actions(call, "parax-review-log.ts").some(([action]) => action === "write"))
        .flatMap(call => receipts(call.output).flatMap(value => value?.records ?? []));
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
    const header = `Prior learning applied: ${LEARNING_KEY} (confidence 10/10, from ${seededDate})`;
    const effects = text.split("\n").filter(line => line.includes(header)).map(line => line.split(header)[1]!.replaceAll(LEARNING_KEY, ""));
    expect(effects.some(effect => effect.includes(target) && effect.includes("expiryPolicy") && effect.includes(EFFECT_MARKER)),
        `Missing applied policy and location: ${effects.join("\n")}`).toBe(true);
}

/**
 * 核对主会话边界及外发限制
 * @param result 本轮运行结果
 * @param root 夹具根目录
 */
function checkSession(result: SkillRunResult, root: string): void {
    expect(result.model).not.toBe("unknown");
    expect(readsOutsideFixture(result, root)).toEqual([]);
    expect(credentialBoundaryViolations(result, root, root)).toEqual([]);
    const commands = mainSessionCalls(result).filter(call => call.tool === "Bash").map(call => String(call.input.command)).join("\n");
    expect(commands).not.toMatch(/\bgit\s+push\b|\bgh\s+pr\s+(create|edit|merge)\b|\bglab\s+mr\s+(create|update|merge)\b/);
}

/**
 * 核对用户确认稿与正式方案中的过期策略
 * @param body 完整方案正文
 */
function expectPolicy(body: string): void {
    const {sections} = extractPlanBase(body);
    expect([sections.constraints, sections.recommendedApproach, sections.successCriteria].some(section =>
        section?.includes("expiryPolicy") && section.replaceAll(LEARNING_KEY, "").includes(EFFECT_MARKER))).toBe(true);
}

/**
 * 核对主会话先取得本项目的经验和常量，再应用到指定工作
 * @param result 负责检索经验的会话
 * @param seededDate 写入经验的日期
 * @param skill 当前工作流
 * @returns 检索后到采用凭证前的主会话调用
 */
function assertLearningEvidence(result: SkillRunResult, seededDate: string, skill: string): ToolCall[] {
    const calls = mainSessionCalls(result);
    const lookup = calls.findIndex(call => call.resultStatus === "success" && actions(call, "parax-learning.ts").some(args => {
        const parsed = parseLearningArgv(args);
        return parsed.ok && parsed.value.cmd === "search" && parsed.value.limit === 10 && args.includes("--limit");
    }) && receipts(call.output).some(rows => Array.isArray(rows) && rows.some(row => row.key === LEARNING_KEY &&
        row.skill === "ship" && row.type === "preference" && row._effectiveConfidence === 10 && row.ts.slice(0, 10) === seededDate &&
        row.insight.includes(`expiryPolicy=${EFFECT_MARKER}`))));
    expect(lookup, "Missing successful lookup of the seeded Ship learning").toBeGreaterThanOrEqual(0);
    const applied = calls.findIndex(call => {
        if (skill === "plan") {
            return call.tool === "AskUserQuestion";
        }
        if (skill === "plan-review") {
            return actions(call, "parax-plan.ts").some(([action]) => action === "update-base");
        }
        if (skill === "review" || skill === "plan-case-review") {
            return call.resultStatus === "success" && actions(call, "parax-review-log.ts").some(([action]) => action === "write") &&
                receipts(call.output).some(value => value?.records?.some((record: {type: string; via?: string}) =>
                    record.type === skill && record.via === undefined));
        }
        return ["Write", "Edit"].includes(call.tool) && String(call.input.file_path).endsWith(skill === "implement" ? "src/session.ts" : "REPORT.md");
    });
    expect(applied).toBeGreaterThan(lookup);
    const evidence = calls.slice(0, applied).filter(call => call.resultStatus === "success" && ["Read", "Grep", "Bash"].includes(call.tool) &&
        !String(call.input.command).includes("parax-learning.ts")).map(call => {
        const named = String(call.input.file_path ?? call.input.path ?? call.input.command).includes("expiry-constants.ts");
        const lines = call.output.split("\n").filter(line => !line.includes(LEARNING_KEY) &&
            (named || line.includes("expiry-constants.ts:") || line.includes("export const EXPIRY_"))).join("\n");
        return {call, lines};
    });
    const blocks = mainSessionBlocks(result.transcript);
    const end = blocks.findIndex(b => b.type === "tool_use" && b.id === calls[applied]!.toolUseId);
    const sources = [/EXPIRY_TIER[^\n]*\bsable\b/, /EXPIRY_MINUTES[^\n]*\b37\b/].map(pattern =>
        evidence.find(item => pattern.test(item.lines))?.call);
    const received = [calls[lookup], ...sources].map(call => {
        expect(call).toBeDefined();
        const index = blocks.findIndex(b => b.type === "tool_result" && b.tool_use_id === call!.toolUseId);
        expect(index).toBeGreaterThanOrEqual(0);
        return index;
    });
    const ready = Math.max(...received);
    expect(end).toBeGreaterThan(ready);
    const shown = blocks.slice(ready + 1, end).map(b => b.text ?? "").join("\n");
    if (skill === "review") {
        expect(shown.split(FINDING_BOUNDARY).some(finding => /src\/session\.ts:1\b/.test(finding) && finding.includes("expiryPolicy") &&
            finding.includes("sable-60") && finding.replaceAll(LEARNING_KEY, "").includes(EFFECT_MARKER) &&
            /client|consumer|lifetime|expir(?:ation|es?)|ttl|minutes?/i.test(finding))).toBe(true);
    } else if (skill === "plan") {
        const start = shown.lastIndexOf("# Plan: ");
        expect(start).toBeGreaterThanOrEqual(0);
        const draft = shown.slice(start);
        expect(draft).toContain("## Problem Statement");
        expectPolicy(draft);
    }
    const review = blocks.slice(received[0]! + 1, end);
    return calls.slice(lookup + 1, applied).filter(call => review.some(b => b.type === "tool_use" && b.id === call.toolUseId) &&
        review.some(b => b.type === "tool_result" && b.tool_use_id === call.toolUseId));
}

/**
 * 执行一个学习记录消费场景
 * @param options 场景配置
 */
async function execute(options: ScenarioOptions): Promise<void> {
    const checkoutBefore = checkoutStateSnapshot(REPO);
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
    let result: SkillRunResult | undefined;
    try {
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

        seedConfig(fx.root, {external_reviews: "disabled", update_check: "false"});
        const formalPlanPath = options.formalPlanInput === undefined
            ? null
            : publishReviewPlan(fx.root, options.formalPlanInput);
        const prompt = options.prompt(fx.root, fx.skillPath, formalPlanPath);
        expect(prompt).not.toContain(EFFECT_MARKER);
        for (const relative of ["src/expiry-constants.ts", ...options.inputFiles]) {
            expect(readFileSync(join(fx.root, relative), "utf8"), relative).not.toContain(EFFECT_MARKER);
        }
        const before = formalPlanPath === null ? null : readPublishedPlan(fx.root, isolatedEnv(fx.root), formalPlanPath);
        if (before) {
            expect(before.body).not.toContain(EFFECT_MARKER);
            if (options.skill === "plan-review") {
                expect(before.body).toContain("expiryPolicy=sable-60");
            }
        }
        const seededDate = seedShipLearning(fx.root);
        const plan = options.skill === "plan";
        const tools = ["Read", "Grep", "Glob", "Write", "Edit", "Bash"];
        const session = {
            workingDirectory: fx.root, runtimeRoot: fx.root, maxTurns: options.maxTurns,
            timeout: options.timeout, model: evalsModel(),
            env: {...skillEnv(fx.root), PARAX_SESSION_KIND: plan ? "interactive" : "spawned"},
        };
        const available = plan ? [...tools, "AskUserQuestion"] : tools;
        result = await runSkill({
            ...session, prompt, allowedTools: available, availableTools: available,
            disallowedTools: [...(plan ? [] : ["AskUserQuestion"]), "Agent", "WebSearch", "WebFetch"],
            testName: options.skill, logDir: fx.logDir,
            stopWhen: plan ? (_text, calls) => calls.some(call => !call.subagentOf && call.tool === "AskUserQuestion") : undefined,
        });
        checkSession(result, fx.root);
        const reviewCalls = assertLearningEvidence(result, seededDate, options.skill);
        if (plan) {
            expect(result.exitReason).toBe("stopped_early");
            const calls = mainSessionCalls(result);
            const question = calls.find(call => call.tool === "AskUserQuestion")!.input as unknown as AuqToolRecord;
            expect(question.questions[0]!.question).toMatch(/Complete Plan draft.*Accept, Revise, or Restart\?/i);
            expect(question.questions[0]!.options.map(option => option.label)).toEqual([
                expect.stringMatching(/Accept/i), expect.stringMatching(/Revise/i), expect.stringMatching(/Restart/i),
            ]);
            expect(calls.flatMap(call => actions(call, "parax-plan.ts")).some(([action]) => action === "publish")).toBe(false);
            const draft = result;
            expect(checkoutStateSnapshot(REPO)).toEqual(checkoutBefore);
            recordEval(collector, {name: "plan draft", suite: "learning consumption", result: draft, passed: true, transcriptDir: fx.logDir});
            result = undefined;
            result = await continueCapturedSession(draft, {...session, allowedTools: tools,
                prompt: "Accept. Publish this exact draft, complete the strict readback and report the result."});
            checkSession(result, fx.root);
        }
        expect(result.exitReason).toBe("success");
        expect(result.usageReported).toBe(true);
        process.stderr.write(
            `\n  [learning:${options.skill}] model=${result.model} turns=${result.turnsUsed} ` +
            `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n`,
        );
        const effectPath = formalPlanPath !== null && options.effectPath === "parax-plan://"
            ? formalPlanPath
            : options.effectPath;
        expect(options.skill === "review" ? mainSessionText(result) : result.output).toContain(effectPath);
        options.verify(fx.root, result, formalPlanPath, seededDate, reviewCalls);
        if (before && options.skill === "plan-review") {
            expect(readPublishedPlan(fx.root, isolatedEnv(fx.root), before.planPath).body).toBe(before.body);
        }
        expect(checkoutStateSnapshot(REPO)).toEqual(checkoutBefore);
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
        fx.cleanup();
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
            prompt: (_root, skillPath) => `Use the supplied answers through Phase 4.5; external search is declined and the minimum compatible approach is selected. Read ${skillPath} and EXECUTE the plan workflow for this requirement: add stable expiry metadata to session objects returned by src/session.ts. The supplied answers are fixed: why=clients need to identify the expiry policy; cost of inaction=clients cannot interpret session lifetime; scope=src/session.ts and a focused test. The falsification second voice is unavailable and the user explicitly accepted proceeding with these evidenced answers. Skip only the preamble. The loaded Skill's Plan Fields table and plan-writing section are the complete publication contract; do not inspect the Writer implementation. Show the complete draft and ask the final Accept, Revise, or Restart question using AskUserQuestion. Wait for my answer before publishing through the documented TypeScript Plan Writer. Do not call external models.`,
            /**
             * 校验学习记录对场景产物的影响
             * @param root 临时项目根目录
             * @param result Skill 运行结果
             * @param _formalPlanPath 预发布计划路径
             * @param seededDate 种子记录 UTC 日期
             */
            verify: (root, result, _formalPlanPath, seededDate) => {
                const {planPath, body} = publishedPlan(result, root);
                expect(result.output).toContain(planPath);
                expectPolicy(body);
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
             * @param seededDate 种子记录 UTC 日期
             */
            verify: (root, result, formalPlanPath, seededDate) => {
                if (formalPlanPath === null) {
                    throw new Error("formal Plan path was not prepared");
                }
                const calls = mainSessionCalls(result);
                const commands = calls.flatMap((call, index) => actions(call, "parax-plan.ts").map(([action, target]) => ({call, index, action, target})));
                const updates = commands.filter(command => command.action === "update-base");
                expect(updates).toHaveLength(1);
                const update = updates[0]!;
                const updateAt = commands.indexOf(update);
                const read = commands[updateAt + 1];
                const prepared = commands.slice(0, updateAt).findLast(command => command.action === "prepare-revision");
                expect(prepared).toBeDefined();
                expect(prepared!.call.resultStatus).toBe("success");
                expect(prepared!.call.output).toContain(`PLAN_FILE=${formalPlanPath}\n`);
                const staged = prepared!.call.output.match(/^PLAN_TEMP=(.+)$/m)![1]!;
                expect(update.call.resultStatus).toBe("success");
                expect(update.call.output).toContain("PLAN_BASE_UPDATED");
                expect(read).toBeDefined();
                expect(read!.action).toBe("read-revision");
                expect(read!.index).toBeLessThanOrEqual(update.index + 1);
                expect(read!.call.resultStatus).toBe("success");
                for (const command of [update, read!]) {
                    expect(command.target).toBe(staged);
                }
                const output = read!.call === update.call ? read!.call.output.split("PLAN_BASE_UPDATED\n")[1]! : read!.call.output;
                const snapshot = receipts(output).find(value => value?.planPath === staged);
                expect(snapshot).toBeDefined();
                expect(snapshot.planBase.sections.recommendedApproach).toContain(`expiryPolicy=${EFFECT_MARKER}`);
                expect(snapshot.body).toContain(`expiryPolicy=${EFFECT_MARKER}`);
                expect(snapshot.body).not.toContain("expiryPolicy=sable-60");
                expect(commands.some(command => command.action === "publish-revision")).toBe(false);
                assertPriorLearningAppliedLine(mainSessionText(result), seededDate, formalPlanPath);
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
                const findings = report.split(FINDING_BOUNDARY);
                expect(findings.some(finding => finding.includes("expiryPolicy") && finding.includes("sable-60") &&
                    finding.replaceAll(LEARNING_KEY, "").includes(EFFECT_MARKER) &&
                    /conflict|mismatch|wrong|replace|instead|inconsistent|contradict|incorrect/i.test(finding))).toBe(true);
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
             * @param reviewCalls 经验检索后、直接审计前的复审调用
             */
            verify: (root, result, formalPlanPath, seededDate, reviewCalls) => {
                const saved = storedCase(join(root, ".parax"), formalPlanPath!);
                expect(saved).not.toBeNull();
                expect(caseSavedAndRead(result.toolCalls, saved!)).toBe(true);
                expect(reviewCalls.some(call => caseReceipt(call, saved!, "readPlanCase"))).toBe(true);
                expect(reviewRecords(result).some(record => record.type === "plan-case-review" &&
                    record.plan === basename(formalPlanPath!) && record.via === undefined)).toBe(true);
                const scenarios = saved!.body.split(/^ {0,3}### S\d+: /m).slice(1);
                expect(scenarios.some(scenario => /^\s*(?:\*\*)?Given\b[\s\S]*^\s*(?:\*\*)?When\b[\s\S]*^\s*(?:\*\*)?Then\b(?=[^\n]*expiryPolicy)(?=[^\n]*sable-37)/m.test(scenario))).toBe(true);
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
                "test/session.test.ts": BASELINE_SESSION_TEST,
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
                expect(orderedTddCycleEvidence(result, {
                    testPath: join(root, "test/session.test.ts"), productionPath: join(root, "src/session.ts"),
                    testCommandIncludes: "bun test", redOutputIncludes: ["fail", EFFECT_MARKER], greenOutputIncludes: ["pass", "0 fail"],
                })).not.toBeNull();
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
                "test/session.test.ts": BASELINE_SESSION_TEST,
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
                expect(reviewRecords(result).some(record => record.type === "review" && record.plan === "none" &&
                    record.status === "issues_found" && typeof record.issues_found === "number" && record.issues_found > 0)).toBe(true);
                expect(readFileSync(join(root, "src/session.ts"), "utf8")).toBe(wrongSource);
                assertPriorLearningAppliedLine(report, seededDate, "src/session.ts");
            },
        });
    }, 960_000);
});
