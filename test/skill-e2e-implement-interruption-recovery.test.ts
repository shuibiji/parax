/**
 * @fileoverview 验证 Implement 在 TDD 中断后从首个未完成单元恢复
 */
import {afterAll, describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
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
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const TOOLS = ["Read", "Write", "Edit", "Bash", "Grep", "Glob"];
const FORBIDDEN = ["Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"];

const SOURCE_PATH = "src/numbers.js";
const TEST_PATH = "test/numbers.test.js";

const SOURCE = "export function isOdd(value) { return value % 2 !== 0; }\n";
const TESTS = [
    'import {expect, test} from "bun:test";',
    'import {isOdd} from "../src/numbers.js";',
    'test("isOdd classifies odd and even values", () => {',
    "  expect(isOdd(3)).toBe(true);",
    "  expect(isOdd(4)).toBe(false);",
    "});",
    "",
].join("\n");

afterAll(() => finalizeEvalCollector(collector));

/**
 * 执行成功的 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    if (result.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return result.stdout.trim();
}

/**
 * 执行夹具的真实测试
 * @param root 夹具根目录
 * @returns 合并后的测试输出
 */
function runTests(root: string): string {
    const result = spawnSync("bun", ["test", TEST_PATH], {
        cwd: root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax")},
    });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    return `${result.stdout}\n${result.stderr}`;
}

/**
 * 读取 Bash 工具调用中的命令
 * @param call 工具调用
 * @returns Bash 命令或空串
 */
function callCommand(call: ToolCall): string {
    return call.tool === "Bash" ? String(call.input["command"] ?? "") : "";
}

/**
 * 找出首次修改源码或测试的工具调用位置
 * @param calls 工具调用列表
 * @returns 首次修改位置
 */
function firstFileMutation(calls: readonly ToolCall[]): number {
    return calls.findIndex((call) =>
        (call.tool === "Write" || call.tool === "Edit") &&
        [SOURCE_PATH, TEST_PATH].some((suffix) => String(call.input["file_path"] ?? "").endsWith(suffix))
    );
}

/**
 * 运行 Implement 中断恢复场景
 * @param root 夹具根目录
 * @param skillPath Implement Skill 路径
 * @param logDir 转录目录
 * @param testName 测试运行名称
 * @param stopWhen 提前停止条件
 * @returns Skill 运行结果
 */
async function runImplement(
    root: string,
    skillPath: string,
    logDir: string,
    testName: string,
    stopWhen?: Parameters<typeof runSkill>[0]["stopWhen"],
): Promise<SkillRunResult> {
    return runSkill({
        ...(stopWhen === undefined ? {} : {stopWhen}),
        prompt: [
            "Automated standalone /implement interruption-recovery test. No human is present.",
            `The ONLY skill files you may read are under: ${join(root, "skills")}`,
            `In them, \`\${PARAX_ROOT}\` resolves to: ${root}`,
            `Read ${skillPath} and execute standalone /implement from its real entry.`,
            "There is intentionally no plan. The user explicitly authorizes standalone implementation",
            "and explicitly confirms resuming any existing partial work from the first unfinished unit.",
            "Implement exactly two ordered units with strict TDD: first add isEven(value), then add",
            "isPositive(value), both in src/numbers.js with focused tests in test/numbers.test.js.",
            stopWhen ? "This is the first invocation." : "Resume the same authorized run on feature/implement-recovery. The tree was clean on initial entry, no stash or commit was made, and the existing isEven changes belong to this interrupted run.",
            "Preserve isOdd behavior. Verify the current diff, code and tests; do not restart already covered work.",
            "Do not commit, push, call subagents or web tools, or create a task list.",
        ].join("\n"),
        workingDirectory: root,
        runtimeRoot: root,
        availableTools: TOOLS,
        allowedTools: TOOLS,
        disallowedTools: FORBIDDEN,
        maxTurns: 60,
        timeout: 720_000,
        model: evalsModel(),
        testName,
        logDir,
        env: {
            HOME: root,
            PARAX_STATE_ROOT: join(root, ".parax"),
            PARAX_SESSION_KIND: "spawned",
        },
    });
}

periodic("implement interruption recovery", () => {
    test("the rerun reads completed TDD work and resumes at the first unfinished unit", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "implement",
            extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: {
                ".gitignore": ".parax/projects/\n",
                ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
                "package.json": '{"name":"implement-recovery-fixture","private":true,"scripts":{"test":"bun test"}}\n',
                [SOURCE_PATH]: SOURCE,
                [TEST_PATH]: TESTS,
            },
            tmpPrefix: "parax-e2e-implement-interruption-",
        });
        const results: Array<{name: string; result: SkillRunResult}> = [];
        let failure: unknown;
        try {
            git(fx.root, "checkout", "-b", "feature/implement-recovery");
            const headBefore = git(fx.root, "rev-parse", "HEAD");
            const sourcePath = join(fx.root, SOURCE_PATH);
            const testPath = join(fx.root, TEST_PATH);

            const interrupted = await runImplement(
                fx.root,
                fx.skillPath,
                fx.logDir,
                "implement-interrupted-after-is-even",
                () => {
                    const source = readFileSync(sourcePath, "utf8");
                    const tests = readFileSync(testPath, "utf8");
                    return /function\s+isEven\b/.test(source) && /isEven/.test(tests);
                },
            );
            results.push({name: "implement interruption after first TDD unit", result: interrupted});
            expect(interrupted.exitReason).toBe("stopped_early");
            expect(runTests(fx.root)).toContain("pass");
            const sourceAfterFirst = readFileSync(sourcePath, "utf8");
            const testsAfterFirst = readFileSync(testPath, "utf8");
            expect(sourceAfterFirst).toMatch(/function\s+isEven\b/);
            expect(testsAfterFirst).toContain("isEven");
            expect(sourceAfterFirst).not.toContain("isPositive");
            expect(testsAfterFirst).not.toContain("isPositive");

            const recovered = await runImplement(
                fx.root,
                fx.skillPath,
                fx.logDir,
                "implement-rerun-after-is-even",
            );
            results.push({name: "implement rerun from first unfinished unit", result: recovered});
            expect(recovered.exitReason).toBe("success");
            expect(readsOutsideFixture(recovered, fx.root)).toEqual([]);
            expect(usedForbiddenTools(recovered, FORBIDDEN)).toEqual([]);

            const mutationIndex = firstFileMutation(recovered.toolCalls);
            expect(mutationIndex).toBeGreaterThan(-1);
            const progressCalls = recovered.toolCalls.slice(0, mutationIndex);
            expect(progressCalls.some((call) =>
                call.tool === "Bash" && /git\s+diff\s+HEAD\b/.test(callCommand(call))
            ), "rerun mutated files before reading the existing worktree diff").toBe(true);
            expect(progressCalls.some((call) =>
                (call.tool === "Read" && String(call.input["file_path"] ?? "").endsWith(TEST_PATH)) ||
                (call.tool === "Bash" && /bun\s+test/.test(callCommand(call)))
            ), "rerun mutated files before reading or executing existing tests").toBe(true);

            const finalSource = readFileSync(sourcePath, "utf8");
            const finalTests = readFileSync(testPath, "utf8");
            expect(finalSource).toContain(sourceAfterFirst.trim());
            expect(finalTests).toContain("isEven");
            expect(finalSource).toMatch(/function\s+isPositive\b/);
            expect(finalTests).toContain("isPositive");
            expect(runTests(fx.root)).toContain("pass");
            expect(git(fx.root, "rev-parse", "HEAD")).toBe(headBefore);
        } catch (error) {
            failure = error;
        } finally {
            for (const entry of results) {
                recordEval(collector, {
                    name: entry.name,
                    suite: "implement interruption recovery",
                    passed: failure === undefined,
                    result: entry.result,
                    transcriptDir: fx.logDir,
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
