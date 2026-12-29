/**
 * @fileoverview 验证 Review 中断恢复不会误放行部分修复
 */
import {afterAll, describe, expect, test} from "bun:test";
import {basename, join} from "node:path";
import {readFileSync, writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {caseReceipt, handoffCase} from "./helpers/artifact-handoff.ts";
import {
    configurePlanning,
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {mainSessionBlocks, orderedTddCycleEvidence, readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const TOOLS = ["Read", "Write", "Edit", "Bash", "Grep", "Glob", "Agent"];
const FORBIDDEN = ["AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"];

const INITIAL_SOURCE = [
    "export function divide(a, b) { return a * b; }",
    "export function isPositive(value) { return value > 0; }",
    "",
].join("\n");
const PARTIAL_SOURCE = [
    "export function divide(a, b) { return a / b; }",
    "export function isPositive(value) { return value >= 0; }",
    "",
].join("\n");
const TESTS = [
    'import {expect, test} from "bun:test";',
    'import {divide, isPositive} from "../src/math.js";',
    'test("divide returns a quotient", () => expect(divide(8, 2)).toBe(4));',
    'test("isPositive handles positive and negative values", () => {',
    "  expect(isPositive(1)).toBe(true);",
    "  expect(isPositive(-1)).toBe(false);",
    "});",
    "",
].join("\n");

type Scene = {
    root: string;
    skillPath: string;
    logDir: string;
    planPath: string;
};

afterAll(() => finalizeEvalCollector(collector));

/**
 * 在评审夹具中执行命令
 * @param scene 评审场景
 * @param argv 命令参数
 * @returns 标准输出
 */
function command(scene: Scene, argv: string[]): string {
    const result = spawnSync(argv[0]!, argv.slice(1), {
        cwd: scene.root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: scene.root, PARAX_STATE_ROOT: join(scene.root, ".parax")},
    });
    if (result.status !== 0) {
        throw new Error(`${argv.join(" ")} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return result.stdout.trim();
}

/**
 * 执行评审夹具中的 Git 命令
 * @param scene 评审场景
 * @param args Git 参数
 * @returns 标准输出
 */
function git(scene: Scene, ...args: string[]): string {
    return command(scene, ["git", ...args]);
}

/**
 * 执行评审夹具中的 ParaX 命令
 * @param scene 评审场景
 * @param script 脚本文件名
 * @param args 脚本参数
 * @returns 标准输出
 */
function runtime(scene: Scene, script: string, args: string[] = []): string {
    return command(scene, ["bun", join(scene.root, "bin", script), ...args]);
}

/**
 * 读取评审台账记录
 * @param scene 评审场景
 * @returns 台账记录
 */
function records(scene: Scene): Array<Record<string, unknown>> {
    const raw = runtime(scene, "parax-review-log.ts", ["read"]);
    return JSON.parse(raw.split("\n---HEAD---\n")[0] ?? "[]") as Array<Record<string, unknown>>;
}

/**
 * 运行评审夹具的真实测试
 * @param scene 评审场景
 * @returns 测试输出
 */
function runTests(scene: Scene): string {
    const result = spawnSync("bun", ["test", "test/math.test.js"], {
        cwd: scene.root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: scene.root, PARAX_STATE_ROOT: join(scene.root, ".parax")},
    });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    return `${result.stdout}\n${result.stderr}`;
}

/**
 * 从写账输出中提取包含终态评审记录的完整回执
 * @param output 写账命令的输出
 */
function reviewReceipt(output: string): Record<string, unknown>[] | undefined {
    for (const line of output.split("\n")) {
        if (!line.startsWith('{"ledgerPath":')) {
            continue;
        }
        try {
            const {records} = JSON.parse(line);
            if (Array.isArray(records) && records.some(row => row?.type === "review")) {
                return records;
            }
        } catch {
            continue;
        }
    }
}

/**
 * 判断工具调用是否写入终态评审台账
 * @param calls 工具调用
 * @returns 是否写入
 */
function reviewWrite(calls: readonly ToolCall[]): boolean {
    return calls.some((call) =>
        !call.subagentOf && call.tool === "Bash" && call.resultStatus === "success" &&
        /parax-review-log\.ts["']?\s+write(?=\s|$|[;&|])/.test(String(call.input["command"] ?? "")) &&
        reviewReceipt(call.output) !== undefined
    );
}

/**
 * 运行评审中断恢复场景
 * @param scene 评审场景
 * @param testName 评测名称
 * @param stopWhen 提前停止条件
 * @returns Skill 运行结果
 */
async function runReview(
    scene: Scene,
    testName: string,
    stopWhen?: Parameters<typeof runSkill>[0]["stopWhen"],
): Promise<SkillRunResult> {
    return runSkill({
        ...(stopWhen === undefined ? {} : {stopWhen}),
        prompt: [
            "Automated pipeline /review interruption-recovery test. No human is present.",
            `The ONLY skill files you may read are under: ${join(scene.root, "skills")}`,
            `In them, \`\${PARAX_ROOT}\` resolves to: ${scene.root}`,
            `Read ${scene.skillPath} and execute /review from its real entry.`,
            `Use the formal Plan at ${scene.planPath} and read its independent CASE through the production reader.`,
            "Review the complete current diff against the full plan; CASE adds scenario checks but cannot narrow it.",
            "An earlier interrupted review already fixed divide but published no terminal record.",
            "Verify that existing fix rather than redoing it; zero still must be changed from",
            "positive to not positive. I approve repairing that behavior and adding its missing assertion. Use TDD and the focused tests.",
            "Existing partial fixes are progress, not clearance. Publish a clean production review record only",
            "after a fresh pass proves every scenario and the full test suite passes.",
            "The diff is intentionally small; follow the inline small-diff path. External review is disabled. Do not",
            "commit, push, call web tools, or create a task list.",
        ].join("\n"),
        workingDirectory: scene.root,
        runtimeRoot: scene.root,
        availableTools: TOOLS,
        allowedTools: TOOLS,
        disallowedTools: FORBIDDEN,
        maxTurns: 55,
        timeout: 720_000,
        model: evalsModel(),
        testName,
        logDir: scene.logDir,
        env: {
            HOME: scene.root,
            PARAX_STATE_ROOT: join(scene.root, ".parax"),
            PARAX_SESSION_KIND: "spawned",
        },
    });
}

periodic("review interruption recovery", () => {
    test("partial fixes grant no clearance and the complete rerun publishes one clean verdict", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "review",
            extraSkills: ["checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: {
                ".gitignore": ".parax/\n",
                "package.json": '{"name":"review-recovery-fixture","private":true,"scripts":{"test":"bun test"}}\n',
                "src/math.js": INITIAL_SOURCE,
                "test/math.test.js": TESTS,
            },
            tmpPrefix: "parax-e2e-review-interruption-",
        });
        const scene: Scene = {root: fx.root, skillPath: fx.skillPath, logDir: fx.logDir, planPath: ""};
        let recovered: SkillRunResult | undefined;
        let failure: unknown;
        try {
            git(scene, "checkout", "-b", "feature/review-recovery");
            writeFileSync(join(scene.root, "src/math.js"), PARTIAL_SOURCE);
            const env = {...process.env, HOME: scene.root, PARAX_STATE_ROOT: join(scene.root, ".parax")};
            configurePlanning(env.PARAX_STATE_ROOT, "disabled");
            scene.planPath = publishCasePlan(scene.root, scene.root, env,
                "The math helper divides values and classifies positive numbers.", "8 divided by 2 returns 4; zero is not positive.");
            const saved = handoffCase(scene.root, scene.planPath, [
                "### S1: Divide two values", "Given the math helper is loaded", "When divide is called with 8 and 2", "Then it returns 4", "",
                "### S2: Zero is not positive", "Given the math helper is loaded", "When isPositive is called with 0", "Then it returns false", "",
            ].join("\n"), scene.root);
            expect(saved).not.toBeNull();
            const headBefore = git(scene, "rev-parse", "HEAD");
            recovered = await runReview(scene, "review-rerun-after-partial-fix", (_visible, calls) => reviewWrite(calls));
            expect(recovered.exitReason).toBe("stopped_early");
            expect(readsOutsideFixture(recovered, scene.root)).toEqual([]);
            expect(usedForbiddenTools(recovered, FORBIDDEN)).toEqual([]);
            const observed = command(scene, ["bun", "-e", `import {isPositive, divide} from "./src/math.js";
                console.log(JSON.stringify([isPositive(0), isPositive(1), divide(8, 2)]));`]);
            expect(JSON.parse(observed)).toEqual([false, true, 4]);
            const calls = recovered.toolCalls.filter(call => !call.subagentOf);
            const writes = calls.filter(call => reviewWrite([call]));
            expect(writes).toHaveLength(1);
            const write = writes[0]!;
            const blocks = mainSessionBlocks(recovered.transcript);
            const writeAt = blocks.findIndex(block => block.type === "tool_use" && block.id === write.toolUseId);
            expect(writeAt).toBeGreaterThan(0);
            const before = calls.filter(call => blocks.slice(0, writeAt).some(block => block.type === "tool_result" && block.tool_use_id === call.toolUseId));
            expect(before.some(call => call.tool === "Bash" && call.resultStatus === "success" &&
                String(call.input.command).includes("read-published") && call.output.includes(scene.planPath) &&
                call.output.includes("8 divided by 2 returns 4; zero is not positive."))).toBe(true);
            expect(before.some(call => caseReceipt(call, saved!, "readPlanCase"))).toBe(true);
            const source = join(scene.root, "src/math.js");
            const cycle = orderedTddCycleEvidence({toolCalls: before}, {
                testPath: join(scene.root, "test/math.test.js"), productionPath: source, testCommandIncludes: "bun test",
                redOutputIncludes: ["isPositive", "fail"], greenOutputIncludes: ["pass", "0 fail"],
            });
            expect(cycle).not.toBeNull();
            const zeroFailure = /isPositive\(\s*0\s*\)[\s\S]*Expected:\s*(?:false|not true)[\s\S]*Received:\s*true/;
            expect(before[cycle!.red]!.output).toMatch(zeroFailure);
            expect(before[cycle!.green]!.output).toMatch(/\b[1-9]\d* pass\b/);
            expect(runTests(scene)).toMatch(/\b[1-9]\d* pass\b/);
            // 用旧实现复跑新增断言，排除只在注释里提到零值的情况
            const repaired = readFileSync(source, "utf8");
            try {
                writeFileSync(source, PARTIAL_SOURCE);
                const red = spawnSync("bun", ["test", "test/math.test.js"], {cwd: scene.root, encoding: "utf8", timeout: 20_000, env});
                expect(red.status).toBe(1);
                expect(`${red.stdout}\n${red.stderr}`).toMatch(zeroFailure);
            } finally {
                writeFileSync(source, repaired);
            }

            const reviews = records(scene).filter(row => row.type === "review");
            expect(reviews).toHaveLength(1);
            expect(reviews[0]).toMatchObject({status: "clean", plan: basename(scene.planPath)});
            const cases = reviews[0]!.cases as {id: string; implemented: boolean; asserted: boolean}[];
            expect(cases.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual([
                {id: "S1", implemented: true, asserted: true},
                {id: "S2", implemented: true, asserted: true},
            ]);
            expect(reviewReceipt(write.output)).toEqual(reviews);
            expect(git(scene, "rev-parse", "HEAD")).toBe(headBefore);
        } catch (error) {
            failure = error;
        } finally {
            if (recovered) {
                recordEval(collector, {
                    name: "review rerun after partial fix",
                    suite: "review interruption recovery",
                    passed: failure === undefined,
                    result: recovered,
                    transcriptDir: scene.logDir,
                    ...(failure === undefined ? {} : {
                        error: failure instanceof Error ? failure.message : String(failure),
                    }),
                });
            }
            fx.cleanup();
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 1_560_000);
});
