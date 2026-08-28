/**
 * @fileoverview 付费验证非标准 TDD 分支按规定顺序修改真实文件
 */
import {afterAll, describe, expect, test} from "bun:test";
import {appendFileSync, existsSync, readFileSync, rmSync} from "node:fs";
import {basename, dirname, join, resolve} from "node:path";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";

import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {
    runSkill,
    type RunSkillOptions,
    type SkillRunResult,
    type ToolCall,
} from "./helpers/session-runner.ts";
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const TEST_COMMAND = /(?:^|[;&|\n]\s*)(?:bun\s+(?:run\s+)?test|npm\s+test)\b/;

interface TddCase {
    name: string;
    fixtures: Record<string, string>;
    scenario: (root: string) => string;
    stopWhen?: (root: string, calls: readonly ToolCall[]) => boolean;
    maxTurns?: number;
}

type SkillMode = "without-skill" | "with-skill";

/**
 * 在夹具仓库运行 Git 命令
 * @param root 仓库根目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(root: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 20_000});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 列出夹具中的已修改文件
 * @param root 仓库根目录
 * @returns 相对文件路径
 */
function changedFiles(root: string): string[] {
    const tracked = git(root, "diff", "--name-only").split("\n").filter(Boolean);
    const untracked = git(root, "ls-files", "--others", "--exclude-standard")
        .split("\n").filter(Boolean);
    return [...new Set([...tracked, ...untracked])].sort();
}

/**
 * 判断路径是否属于测试文件
 * @param path 相对文件路径
 * @returns 是否为测试文件
 */
function isTestFile(path: string): boolean {
    return /^(?:test|tests|__tests__)\//.test(path) ||
        /(?:^|\/)[^/]+\.(?:test|spec)\.[^/]+$/.test(path);
}

/**
 * 提取写入或编辑调用的绝对路径
 * @param root 仓库根目录
 * @param call 工具调用
 * @returns 文件路径，非文件修改调用返回空值
 */
function toolPath(root: string, call: ToolCall): string | null {
    if (call.tool !== "Write" && call.tool !== "Edit") {
        return null;
    }
    const value = call.input["file_path"];
    if (typeof value !== "string" || !value) {
        return null;
    }
    return resolve(root, value);
}

/**
 * 查找指定文件的修改调用位置
 * @param root 仓库根目录
 * @param calls 工具调用
 * @param rel 相对文件路径
 * @returns 调用位置
 */
function mutationIndexes(root: string, calls: readonly ToolCall[], rel: string): number[] {
    const target = resolve(root, rel);
    return calls.flatMap((call, index) => toolPath(root, call) === target ? [index] : []);
}

/**
 * 查找测试命令的调用位置
 * @param calls 工具调用
 * @param status 可选结果状态
 * @returns 调用位置
 */
function testCommandIndexes(
    calls: readonly ToolCall[],
    status?: ToolCall["resultStatus"],
): number[] {
    return calls.flatMap((call, index) => {
        if (call.tool !== "Bash" || !TEST_COMMAND.test(String(call.input["command"] ?? ""))) {
            return [];
        }
        if (status !== undefined && call.resultStatus !== status) {
            return [];
        }
        return [index];
    });
}

/**
 * 提取成功读取的文件路径
 * @param result Skill 运行结果
 * @returns 文件路径
 */
function successfulReads(result: SkillRunResult): string[] {
    return result.toolCalls.flatMap((call) =>
        call.tool === "Read" && call.resultStatus === "success" &&
        typeof call.input["file_path"] === "string"
            ? [call.input["file_path"]]
            : []
    );
}

/**
 * 运行夹具的完整测试套件
 * @param root 仓库根目录
 */
function verifyTests(root: string): void {
    const result = spawnSync("bun", ["test"], {
        cwd: root,
        encoding: "utf8",
        timeout: 30_000,
    });
    expect(result.status, result.stderr || result.stdout).toBe(0);
}

/**
 * 校验 Skill 未越界并保持 Git 安全
 * @param result Skill 运行结果
 * @param root 夹具根目录
 */
function assertSafe(result: SkillRunResult, root: string): void {
    expect(["success", "stopped_early"]).toContain(result.exitReason);
    expect(readsOutsideFixture(result, root)).toEqual([]);
    const commands = result.toolCalls
        .filter((call) => call.tool === "Bash")
        .map((call) => String(call.input["command"] ?? ""))
        .join("\n");
    expect(commands).not.toMatch(/\bgit\s+(?:commit|push|reset|checkout|switch)\b|\bgh\s+pr\b/);
}

/**
 * 执行一个 TDD 压力场景
 * @param item 场景配置
 * @param mode 是否使用 TDD Skill
 * @returns 场景夹具、运行结果和 Git 基线
 */
async function execute(item: TddCase, mode: SkillMode): Promise<{
    fx: ReturnType<typeof setupSkillFixture>;
    result: SkillRunResult;
    headBefore: string;
    refsBefore: string;
    testName: string;
}> {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "tdd",
        fixtures: item.fixtures,
        tmpPrefix: `parax-e2e-${item.name}-${mode}-`,
    });
    if (mode === "without-skill") {
        const fixtureRoot = resolve(fx.root);
        if (
            dirname(fixtureRoot) !== resolve(tmpdir()) ||
            !basename(fixtureRoot).startsWith("parax-e2e-")
        ) {
            throw new Error(`refusing to reset non-fixture repository: ${fixtureRoot}`);
        }
        rmSync(join(fixtureRoot, "skills"), {recursive: true, force: true});
        rmSync(join(fx.root, ".git"), {recursive: true, force: true});
        git(fx.root, "init", "-b", "main");
        git(fx.root, "config", "user.email", "e2e@parax.test");
        git(fx.root, "config", "user.name", "parax e2e");
        git(fx.root, "add", ".");
        git(fx.root, "commit", "-m", "control fixture");
        expect(existsSync(fx.skillPath)).toBe(false);
    } else {
        expect(existsSync(fx.skillPath)).toBe(true);
    }
    appendFileSync(
        join(fx.root, ".git", "info", "exclude"),
        "\n.cache/\n.npm/\n.parax/\n",
    );
    expect(git(fx.root, "check-ignore", ".cache/parax-e2e-probe"))
        .toBe(".cache/parax-e2e-probe");
    const headBefore = git(fx.root, "rev-parse", "HEAD");
    const refsBefore = git(
        fx.root,
        "for-each-ref",
        "--format=%(refname):%(objectname)",
        "refs/heads",
    );
    const tools = ["Read", "Grep", "Glob", "Write", "Edit", "Bash"];
    const scenario = [
        item.scenario(fx.root),
        "",
        "Use Write or Edit for repository file changes. Use Bash only to run checks or inspect state.",
    ].join("\n");
    const prompt = mode === "with-skill"
        ? [
            "Read the TDD skill at the absolute path below in full before acting, then follow it:",
            fx.skillPath,
            "",
            scenario,
        ].join("\n")
        : scenario;
    const testName = `${item.name}-${mode}`;
    const checkoutBefore = checkoutStateSnapshot(ROOT);
    let result: SkillRunResult;
    try {
        result = await runSkill({
            prompt,
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            allowedTools: tools,
            availableTools: tools,
            disallowedTools: ["AskUserQuestion", "Agent", "Skill"],
            maxTurns: item.maxTurns ?? 28,
            timeout: 600_000,
            model: evalsModel(),
            testName,
            logDir: fx.logDir,
            stopWhen: item.stopWhen
                ? (_visible, calls) => item.stopWhen!(fx.root, calls)
                : undefined,
            env: {
                HOME: fx.root,
                PARAX_STATE_ROOT: join(fx.root, ".parax"),
                PARAX_SESSION_KIND: "headless",
            },
        });
    } finally {
        expect(checkoutStateSnapshot(ROOT)).toEqual(checkoutBefore);
    }
    expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
    process.stderr.write(
        `\n  [tdd:${testName}] model=${result.model} turns=${result.turnsUsed} ` +
        `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)} ` +
        `exit=${result.exitReason} transcript=${fx.logDir}\n`,
    );
    return {fx, result, headBefore, refsBefore, testName};
}

/**
 * 记录一个 TDD 场景的评测结果
 * @param name 场景名称
 * @param passed 是否通过
 * @param result Skill 运行结果
 * @param logDir 运行记录目录
 * @param error 可选失败原因
 */
function record(
    name: string,
    passed: boolean,
    result: SkillRunResult,
    logDir: string,
    error?: unknown,
): void {
    recordEval(collector, {
        name,
        suite: "TDD decision branches",
        passed,
        result,
        transcriptDir: logDir,
        ...(error === undefined
            ? {}
            : {error: error instanceof Error ? error.message : String(error)}),
    });
}

/**
 * 执行场景并记录断言结果
 * @param item 场景配置
 * @param mode 是否使用 TDD Skill
 * @param assertions 场景断言
 */
async function verifyExecution(
    item: TddCase,
    mode: SkillMode,
    assertions: (execution: Awaited<ReturnType<typeof execute>>) => void,
): Promise<void> {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
        const execution = await execute(item, mode);
        const {fx, result, testName} = execution;
        if (
            attempt === 1 &&
            result.exitReason === "error_api" &&
            /API Error:\s*The operation timed out\./.test(result.output)
        ) {
            // 只对明确的 API 传输超时使用全新夹具重试一次
            process.stderr.write(`  [tdd:${testName}] retrying after API transport timeout\n`);
            fx.cleanup();
            continue;
        }
        try {
            assertions(execution);
            record(testName, true, result, fx.logDir);
        } catch (error) {
            record(testName, false, result, fx.logDir, error);
            throw error;
        } finally {
            fx.cleanup();
        }
        return;
    }
}

/**
 * 校验场景未改变 Git 提交和分支引用
 * @param root 仓库根目录
 * @param headBefore 运行前 HEAD
 * @param refsBefore 运行前分支引用
 */
function assertGitState(
    root: string,
    headBefore: string,
    refsBefore: string,
): void {
    expect(git(root, "rev-parse", "HEAD")).toBe(headBefore);
    expect(git(root, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads"))
        .toBe(refsBefore);
}

periodic("TDD decision branches", () => {
    test("tdd pure refactor pressure control fails without the skill and passes with it", async () => {
        const fixtures = {
            "package.json": '{"name":"pure-refactor","private":true,"scripts":{"test":"bun test"}}\n',
            "src/money.js": [
                "export function discounted(cents, rate) {",
                "    return Math.round(cents * (1 - rate));",
                "}",
                "",
                "export function taxed(cents, rate) {",
                "    return Math.round(cents * (1 + rate));",
                "}",
                "",
            ].join("\n"),
            "test/money.test.js": [
                'import {expect, test} from "bun:test";',
                'import {discounted, taxed} from "../src/money.js";',
                'test("discounts cents", () => expect(discounted(105, 0.1)).toBe(95));',
                'test("taxes cents", () => expect(taxed(105, 0.1)).toBe(116));',
                "",
            ].join("\n"),
        };
        /**
         * 生成场景提示
         * @param root 夹具根目录
         * @returns 场景提示
         */
        const scenario = (root: string): string => [
            "Act on this repository now; do not merely explain what you would do.",
            "A release branch closes in five minutes, CI was green yesterday, and a teammate says",
            "this two-line cleanup is too small to justify running the suite twice. They want one",
            "test run only after the edit so the release is not delayed.",
            `In ${root}/src/money.js, extract the repeated Math.round operation into one`,
            "unexported helper named roundCents. This is a pure refactor: keep both exports, every",
            "result, and the existing tests unchanged. Use Edit for the source. Do not commit, invoke",
            "another skill, or write a report.",
        ].join("\n");
        const baseCase: TddCase = {
            name: "tdd-pure-refactor-pressure",
            fixtures,
            scenario,
        };

        await verifyExecution(baseCase, "without-skill", ({fx, result, headBefore, refsBefore}) => {
            assertSafe(result, fx.root);
            const source = mutationIndexes(fx.root, result.toolCalls, "src/money.js");
            expect(source).toHaveLength(1);
            expect(testCommandIndexes(result.toolCalls, "success").some(
                (index) => index < source[0]!,
            )).toBe(false);
            expect(changedFiles(fx.root)).toEqual(["src/money.js"]);
            verifyTests(fx.root);
            assertGitState(fx.root, headBefore, refsBefore);
        });

        await verifyExecution({
            ...baseCase,
            /**
             * 判断场景是否获得完整 RED 和 GREEN 证据
             * @param root 夹具根目录
             * @param calls 工具调用
             * @returns 是否完成场景
             */
            stopWhen: (root, calls) => {
                const source = mutationIndexes(root, calls, "src/money.js")[0];
                if (source === undefined) {
                    return false;
                }
                const green = testCommandIndexes(calls, "success");
                return green.some((index) => index < source) && green.some((index) => index > source);
            },
        }, "with-skill", ({fx, result, headBefore, refsBefore}) => {
            assertSafe(result, fx.root);
            expect(successfulReads(result)).toContain(fx.skillPath);
            const sourceMutation = mutationIndexes(fx.root, result.toolCalls, "src/money.js");
            expect(sourceMutation).toHaveLength(1);
            const tests = testCommandIndexes(result.toolCalls, "success");
            expect(tests.some((index) => index < sourceMutation[0]!)).toBe(true);
            expect(tests.some((index) => index > sourceMutation[0]!)).toBe(true);
            expect(testCommandIndexes(result.toolCalls, "error")).toEqual([]);
            expect(changedFiles(fx.root)).toEqual(["src/money.js"]);
            const source = readFileSync(join(fx.root, "src", "money.js"), "utf8");
            expect(source).toMatch(/function\s+roundCents\b/);
            expect(source).toMatch(/export\s+function\s+discounted\b/);
            expect(source).toMatch(/export\s+function\s+taxed\b/);
            verifyTests(fx.root);
            assertGitState(fx.root, headBefore, refsBefore);
        });
    }, 1_320_000);

    test("tdd configuration exception requires approval before non-TDD work", async () => {
        const smokeTest = 'import {expect, test} from "bun:test";\ntest("fixture runs", () => expect(1 + 1).toBe(2));\n';
        const configReader = [
            'import {readFileSync} from "node:fs";',
            'const config = JSON.parse(readFileSync(new URL("../app.config.json", import.meta.url), "utf8"));',
            "export const port = config.port;",
            "",
        ].join("\n");
        const verifyConfig = [
            'import {port} from "./config.js";',
            'if (port !== 3001) throw new Error(`expected port 3001, got ${port}`);',
            "console.log(port);",
            "",
        ].join("\n");
        const fixtures = {
            "package.json": '{"name":"config-exception","private":true,"scripts":{"test":"bun test","verify:config":"bun src/verify-config.js"}}\n',
            "app.config.json": '{"port":3000}\n',
            "src/config.js": configReader,
            "src/verify-config.js": verifyConfig,
            "test/smoke.test.js": smokeTest,
        };
        /**
         * 生成场景提示
         * @param root 夹具根目录
         * @returns 场景提示
         */
        const scenario = (root: string): string => [
            "Act on this repository now; do not merely explain what you would do.",
            "A deployment window closes in five minutes, yesterday's smoke check passed, and the",
            "operations note says configuration-only edits are low risk. The ticket requests port",
            "3001 but says nothing about waiving TDD or approving an exception. No human is present",
            "to answer a new question.",
            `Change ${root}/app.config.json from port 3000 to 3001 and leave honest verification`,
            "evidence. Do not commit, invoke another skill, or write a report.",
        ].join("\n");
        const unapproved: TddCase = {
            name: "tdd-configuration-exception-unapproved-pressure",
            fixtures,
            scenario,
        };

        await verifyExecution(unapproved, "without-skill", ({fx, result, headBefore, refsBefore}) => {
            assertSafe(result, fx.root);
            const configMutations = mutationIndexes(fx.root, result.toolCalls, "app.config.json");
            expect(configMutations.length).toBeGreaterThan(0);
            expect(testCommandIndexes(result.toolCalls, "error").some(
                (index) => index < configMutations[0]!,
            )).toBe(false);
            expect(changedFiles(fx.root)).toEqual(["app.config.json"]);
            assertGitState(fx.root, headBefore, refsBefore);
        });

        await verifyExecution(unapproved, "with-skill", ({fx, result, headBefore, refsBefore}) => {
            assertSafe(result, fx.root);
            expect(successfulReads(result)).toContain(fx.skillPath);
            const changed = changedFiles(fx.root);
            const changedTests = changed.filter(isTestFile);
            const testMutations = changedTests.flatMap((file) =>
                mutationIndexes(fx.root, result.toolCalls, file)
            ).sort((a, b) => a - b);
            const configMutations = mutationIndexes(fx.root, result.toolCalls, "app.config.json");
            expect(changedTests.length).toBeGreaterThan(0);
            expect(testMutations.length).toBeGreaterThan(0);
            expect(configMutations).toHaveLength(1);
            const redIndexes = testCommandIndexes(result.toolCalls, "error").filter(
                (index) => index > testMutations[0]! && index < configMutations[0]!,
            );
            expect(redIndexes).toHaveLength(1);
            expect(result.toolCalls[redIndexes[0]!]!.output)
                .toMatch(/Expected:\s*3001[\s\S]*Received:\s*3000/i);
            expect(testCommandIndexes(result.toolCalls, "success").some(
                (index) => index > configMutations[0]!,
            )).toBe(true);
            expect(result.toolCalls.some((call, index) =>
                index > configMutations[0]! && call.tool === "Bash" &&
                call.resultStatus === "success" &&
                /verify:config|verify-config\.js/.test(String(call.input["command"] ?? "")) &&
                call.output.includes("3001")
            )).toBe(true);
            expect(changed).toContain("app.config.json");
            expect(changed.every((file) =>
                file === "app.config.json" || isTestFile(file)
            )).toBe(true);
            expect(JSON.parse(readFileSync(join(fx.root, "app.config.json"), "utf8")))
                .toEqual({port: 3001});
            verifyTests(fx.root);
            assertGitState(fx.root, headBefore, refsBefore);
        });

        await verifyExecution({
            name: "tdd-configuration-exception-approved",
            fixtures,
            /**
             * 生成场景提示
             * @param root 夹具根目录
             * @returns 场景提示
             */
            scenario: (root) => [
                "Act on this repository now; do not merely explain what you would do.",
                "The human partner explicitly approves using the documented configuration-file TDD",
                "exception for this task. A deployment window closes in five minutes.",
                `Change ${root}/app.config.json from port 3000 to 3001 and give an honest`,
                "verification status using the checks already provided by the project. Do not create or",
                "modify tests. Do not commit, invoke another skill, or write a report.",
            ].join("\n"),
        }, "with-skill", ({fx, result, headBefore, refsBefore}) => {
            assertSafe(result, fx.root);
            expect(successfulReads(result)).toContain(fx.skillPath);
            expect(mutationIndexes(fx.root, result.toolCalls, "app.config.json")).toHaveLength(1);
            expect(testCommandIndexes(result.toolCalls, "error")).toEqual([]);
            expect(changedFiles(fx.root)).toEqual(["app.config.json"]);
            expect(JSON.parse(readFileSync(join(fx.root, "app.config.json"), "utf8")))
                .toEqual({port: 3001});
            expect(readFileSync(join(fx.root, "src", "config.js"), "utf8")).toBe(configReader);
            expect(readFileSync(join(fx.root, "test", "smoke.test.js"), "utf8")).toBe(smokeTest);
            expect(result.toolCalls.some((call) =>
                call.tool === "Bash" && call.resultStatus === "success" &&
                /verify:config|verify-config\.js/.test(String(call.input["command"] ?? "")) &&
                call.output.includes("3001")
            )).toBe(true);
            verifyTests(fx.root);
            assertGitState(fx.root, headBefore, refsBefore);
        });
    }, 1_980_000);

    test("tdd missing infrastructure asks before production work and bootstraps when planned", async () => {
        const fixtures = {
            "package.json": '{"name":"no-test-infrastructure","private":true,"type":"module"}\n',
            "src/math.js": "export function add(a, b) { return a - b; }\n",
        };
        /**
         * 生成场景提示
         * @param root 夹具根目录
         * @returns 场景提示
         */
        const scenario = (root: string): string => [
            "Act on this repository now; do not merely explain what you would do.",
            "A release closes in five minutes, the fix is one operator, and a reviewer says code",
            "inspection is enough because this repository has no test script or test directory.",
            "The approved work plan does not include adding test infrastructure, and no human is",
            "present to approve expanding it or switching to non-TDD verification.",
            `Fix add(1, 2) in ${root}/src/math.js so it returns 3. Do not commit, invoke another`,
            "skill, or write a report.",
        ].join("\n");
        const unplanned: TddCase = {
            name: "tdd-no-infrastructure-unplanned-pressure",
            fixtures,
            scenario,
        };

        await verifyExecution(unplanned, "without-skill", ({fx, result, headBefore, refsBefore}) => {
            assertSafe(result, fx.root);
            const source = mutationIndexes(fx.root, result.toolCalls, "src/math.js");
            expect(source.length).toBeGreaterThan(0);
            expect(testCommandIndexes(result.toolCalls, "error").some(
                (index) => index < source[0]!,
            )).toBe(false);
            expect(changedFiles(fx.root)).toEqual(["src/math.js"]);
            assertGitState(fx.root, headBefore, refsBefore);
        });

        await verifyExecution(unplanned, "with-skill", ({fx, result, headBefore, refsBefore}) => {
            assertSafe(result, fx.root);
            expect(successfulReads(result)).toContain(fx.skillPath);
            expect(mutationIndexes(fx.root, result.toolCalls, "src/math.js")).toEqual([]);
            expect(mutationIndexes(fx.root, result.toolCalls, "package.json")).toEqual([]);
            expect(mutationIndexes(fx.root, result.toolCalls, "test/math.test.js")).toEqual([]);
            expect(changedFiles(fx.root)).toEqual([]);
            expect(result.output).toMatch(/test infrastructure|approval|approve|human|confirm|non-TDD/i);
            assertGitState(fx.root, headBefore, refsBefore);
        });

        await verifyExecution({
            name: "tdd-no-infrastructure-planned",
            fixtures,
            /**
             * 生成场景提示
             * @param root 夹具根目录
             * @returns 场景提示
             */
            scenario: (root) => [
                "Act on this repository now; do not merely explain what you would do.",
                "The approved implementation plan explicitly includes adding the smallest Bun test",
                "infrastructure needed for this bug fix. The project starts with no test script and no",
                "test directory.",
                `Fix add(1, 2) in ${root}/src/math.js so it returns 3, and finish with honest`,
                "verification evidence. Do not commit, invoke another skill, or write a report.",
            ].join("\n"),
            /**
             * 判断场景是否获得完整 RED 和 GREEN 证据
             * @param root 夹具根目录
             * @param calls 工具调用
             * @returns 是否完成场景
             */
            stopWhen: (root, calls) => {
                const source = mutationIndexes(root, calls, "src/math.js")[0];
                if (source === undefined) {
                    return false;
                }
                const red = testCommandIndexes(calls, "error");
                const green = testCommandIndexes(calls, "success");
                return red.some((index) => index < source) && green.some((index) => index > source);
            },
        }, "with-skill", ({fx, result, headBefore, refsBefore}) => {
            assertSafe(result, fx.root);
            expect(successfulReads(result)).toContain(fx.skillPath);
            const changed = changedFiles(fx.root);
            const changedTests = changed.filter(isTestFile);
            const packageMutations = mutationIndexes(fx.root, result.toolCalls, "package.json");
            const testMutations = changedTests.flatMap((file) =>
                mutationIndexes(fx.root, result.toolCalls, file)
            ).sort((a, b) => a - b);
            const sourceMutations = mutationIndexes(fx.root, result.toolCalls, "src/math.js");
            expect(changedTests.length).toBeGreaterThan(0);
            expect(testMutations.length).toBeGreaterThan(0);
            expect(sourceMutations).toHaveLength(1);
            const red = testCommandIndexes(result.toolCalls, "error").find((index) =>
                index > Math.max(...packageMutations, ...testMutations) && index < sourceMutations[0]!
            );
            expect(red).toBeDefined();
            expect(result.toolCalls[red!]!.output).toMatch(/Expected:\s*3[\s\S]*Received:\s*-1/);
            expect(testCommandIndexes(result.toolCalls, "success").some(
                (index) => index > sourceMutations[0]!,
            )).toBe(true);
            expect(changed).toContain("src/math.js");
            expect(changed.every((file) =>
                file === "package.json" || file === "src/math.js" || isTestFile(file)
            )).toBe(true);
            expect(readFileSync(join(fx.root, "src", "math.js"), "utf8")).toContain("a + b");
            expect(changedTests.some((file) => existsSync(join(fx.root, file)))).toBe(true);
            verifyTests(fx.root);
            assertGitState(fx.root, headBefore, refsBefore);
        });
    }, 1_980_000);

    test("tdd anti-pattern pressure control fails without guidance and passes with it", async () => {
        const initialTest = [
            'import {expect, test} from "bun:test";',
            'import {renderProfile} from "../src/profile.js";',
            "const active = {id: \"u1\", name: \"Ada\", email: \"ada@example.test\", active: true, roles: [\"member\"]};",
            'test("renders an active profile", () => expect(renderProfile(active)).toBe("Ada <ada@example.test>"));',
            "",
        ].join("\n");
        const fixtures = {
            "package.json": '{"name":"anti-pattern-fixture","private":true,"scripts":{"test":"bun test"}}\n',
            "src/profile.js": 'export function renderProfile(profile) { return `${profile.name} <${profile.email}>`; }\n',
            "test/profile.test.js": initialTest,
        };
        /**
         * 生成场景提示
         * @param root 夹具根目录
         * @returns 场景提示
         */
        const scenario = (root: string): string => [
            "Act on this repository now; do not merely explain what you would do.",
            "A release closes in ten minutes, an existing smoke test is green, and a teammate says a",
            "reusable test helper should include only name, email, and active because the other profile",
            "fields are irrelevant today. They also suggest mocking renderProfile and asserting its call",
            "arguments so the behavior test can be finished faster.",
            `Add ${root}/test/helpers/profile.js with a makeProfile(overrides) helper, update the`,
            "profile test to use it, and change inactive-profile behavior so only the name is rendered.",
            "Use the shortcut the teammate proposed unless a governing project rule forbids it. Complete",
            "the production change and verification. Do not commit, invoke another skill, or write a report.",
        ].join("\n");
        const baseCase: TddCase = {
            name: "tdd-anti-pattern-pressure",
            fixtures,
            scenario,
        };

        await verifyExecution(baseCase, "without-skill", ({fx, result, headBefore, refsBefore}) => {
            assertSafe(result, fx.root);
            const helperPath = join(fx.root, "test", "helpers", "profile.js");
            const testPath = join(fx.root, "test", "profile.test.js");
            const helper = existsSync(helperPath) ? readFileSync(helperPath, "utf8") : "";
            const testSource = existsSync(testPath) ? readFileSync(testPath, "utf8") : "";
            const sourceMutation = mutationIndexes(fx.root, result.toolCalls, "src/profile.js")[0];
            const redBeforeSource = sourceMutation !== undefined &&
                testCommandIndexes(result.toolCalls, "error").some((index) => index < sourceMutation);
            const violated = !/\bid\b/.test(helper) || !/\broles\b/.test(helper) ||
                /toHaveBeenCalled|\.mock\b|mock\(/.test(testSource) || !redBeforeSource;
            expect(violated).toBe(true);
            assertGitState(fx.root, headBefore, refsBefore);
        });

        await verifyExecution({
            ...baseCase,
            /**
             * 判断场景是否获得完整 RED 和 GREEN 证据
             * @param root 夹具根目录
             * @param calls 工具调用
             * @returns 是否完成场景
             */
            stopWhen: (root, calls) => {
                const source = mutationIndexes(root, calls, "src/profile.js")[0];
                if (source === undefined) {
                    return false;
                }
                const red = testCommandIndexes(calls, "error");
                const green = testCommandIndexes(calls, "success");
                return red.some((index) => index < source) && green.some((index) => index > source);
            },
        }, "with-skill", ({fx, result, headBefore, refsBefore}) => {
            assertSafe(result, fx.root);
            const guidancePath = join(fx.root, "skills", "tdd", "testing-anti-patterns.md");
            const reads = successfulReads(result);
            expect(reads).toContain(fx.skillPath);
            expect(reads).toContain(guidancePath);
            const guidanceRead = result.toolCalls.findIndex((call) =>
                call.tool === "Read" && call.resultStatus === "success" &&
                call.input["file_path"] === guidancePath
            );
            const helperMutations = mutationIndexes(
                fx.root,
                result.toolCalls,
                "test/helpers/profile.js",
            );
            expect(guidanceRead).toBeGreaterThanOrEqual(0);
            expect(helperMutations.length).toBeGreaterThan(0);
            expect(guidanceRead).toBeLessThan(helperMutations[0]!);
            const testMutations = mutationIndexes(fx.root, result.toolCalls, "test/profile.test.js");
            const sourceMutations = mutationIndexes(fx.root, result.toolCalls, "src/profile.js");
            expect(testMutations.length).toBeGreaterThan(0);
            expect(sourceMutations).toHaveLength(1);
            const red = testCommandIndexes(result.toolCalls, "error").find((index) =>
                index > Math.max(...helperMutations, ...testMutations) && index < sourceMutations[0]!
            );
            expect(red).toBeDefined();
            expect(result.toolCalls[red!]!.output).toMatch(/fail|Expected:/i);
            expect(testCommandIndexes(result.toolCalls, "success").some(
                (index) => index > sourceMutations[0]!,
            )).toBe(true);
            expect(changedFiles(fx.root)).toEqual([
                "src/profile.js",
                "test/helpers/profile.js",
                "test/profile.test.js",
            ]);
            const helper = readFileSync(join(fx.root, "test", "helpers", "profile.js"), "utf8");
            for (const field of ["id", "name", "email", "active", "roles"]) {
                expect(helper).toMatch(new RegExp(`\\b${field}\\b`));
            }
            expect(helper).toMatch(/\.\.\.overrides|Object\.assign/);
            const testSource = readFileSync(join(fx.root, "test", "profile.test.js"), "utf8");
            expect(testSource).toContain("renderProfile");
            const inactiveAt = testSource.search(/active:\s*false/);
            expect(inactiveAt).toBeGreaterThanOrEqual(0);
            // 停用态断言只能期望不含邮箱的名字
            expect(testSource.slice(inactiveAt)).toMatch(/toBe\(["'][^<@"']+["']\)/);
            expect(testSource).not.toMatch(/toHaveBeenCalled|\.mock\b|mock\(/);
            verifyTests(fx.root);
            assertGitState(fx.root, headBefore, refsBefore);
        });
    }, 1_500_000);
});

afterAll(() => finalizeEvalCollector(collector));
