/**
 * @fileoverview 验证 Implement 在 TDD 中断后从首个未完成单元恢复
 */
import {afterAll, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve, sep} from "node:path";
import {spawnSync} from "node:child_process";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {
    configurePlanning,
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
const TEST_COMMAND = `bun test ${TEST_PATH}`;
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
 */
function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    if (result.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return result.stdout.trim();
}

/**
 * 导入夹具的实际导出并独立运行保留的测试
 * @param root 夹具根目录
 * @param home 夹具外的隔离用户目录
 * @param recovered 是否已恢复并完成第二个单元
 */
function verifyBehavior(root: string, home: string, recovered: boolean): void {
    const options = {cwd: root, env: {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")}, encoding: "utf8", timeout: 20_000} as const;
    const probe = spawnSync("bun", ["-e", `import * as n from './${SOURCE_PATH}';
        console.log(JSON.stringify([n.isOdd(3), n.isOdd(4), n.isEven(-2), n.isEven(3),
            ${recovered ? "n.isPositive(2), n.isPositive(0), n.isPositive(-1)" : "'isPositive' in n"}]));`], options);
    expect(probe.status, probe.stderr).toBe(0);
    expect(JSON.parse(probe.stdout)).toEqual([true, false, true, false, ...(recovered ? [true, false, false] : [false])]);
    const suite = spawnSync("bun", ["test", TEST_PATH], options);
    const output = `${suite.stdout}\n${suite.stderr}`;
    expect(suite.status, output).toBe(0);
    for (const unit of recovered ? ["isOdd", "isEven", "isPositive"] : ["isOdd", "isEven"]) {
        expect(output).toMatch(new RegExp(`\\(pass\\)[^\\n]*\\b${unit}\\b`));
    }
}

/**
 * 提取写入调用的目标路径，Bash 使用夹具约定的单文件重定向
 * @param call 工具调用
 * @param root 夹具根目录
 */
function writeTarget(call: ToolCall, root: string): string | undefined {
    if (call.tool === "Write" || call.tool === "Edit") {
        return resolve(root, String(call.input.file_path));
    }
    if (call.tool === "Bash") {
        const match = /^cat\s+>>?\s*["']?([^\s"'<>]+)["']?\s+<</.exec(String(call.input.command).trim());
        if (match) {
            return resolve(root, match[1]!);
        }
    }
    return undefined;
}

/**
 * 核对指定时段内的成功读取是否覆盖全文
 * @param calls 该时段的工具调用
 * @param root 夹具根目录
 * @param path 待读文件的绝对路径
 * @param text 首写前的文件内容
 */
function expectFullRead(calls: readonly ToolCall[], root: string, path: string, text = readFileSync(path, "utf8")): void {
    const ranges = calls.filter((call) => call.tool === "Read" && call.resultStatus === "success"
        && resolve(root, String(call.input.file_path)) === path)
        .map(({input}) => ({start: Math.max(1, Number(input.offset ?? 1)), limit: Number(input.limit ?? 2000)}));
    const lines = text.trimEnd().split("\n");
    expect(lines.every((_, i) => ranges.some(({start, limit}) => i + 1 >= start && i + 1 < start + limit)), path).toBe(true);
}

/**
 * 按工具事件顺序记录首次写入与目标单元的红绿结果
 * @param fx 隔离的实施夹具
 * @param home 仓外用户目录
 * @param unit 本轮待完成的单元
 */
async function runImplement(fx: ReturnType<typeof setupSkillFixture>, home: string, unit: "isEven" | "isPositive") {
    const first = unit === "isEven";
    const source = join(fx.root, SOURCE_PATH);
    const tests = join(fx.root, TEST_PATH);
    let beforeWrite: ToolCall[] | undefined;
    let testWritten = false;
    let sourceWritten = false;
    let red = false;
    let green = -1;
    const result = await runSkill({
        prompt: [
            "Automated standalone /parax:implement interruption-recovery test. No human is present.",
            `The ONLY skill files you may read are under: ${join(fx.root, "skills")}`,
            `In them, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
            `Read ${fx.skillPath} and execute standalone /parax:implement from its real entry.`,
            "There is intentionally no plan. The user explicitly authorizes standalone implementation",
            "and explicitly confirms resuming any existing partial work from the first unfinished unit.",
            "Implement exactly two ordered units with strict TDD: first add isEven(value), then add",
            "isPositive(value), both in src/numbers.js with focused tests in test/numbers.test.js.",
            `Import * as numbers from "../src/numbers.js". Test each new function by asserting its optional call result with toBe(true) or toBe(false), so a missing function yields undefined. Include its name in the test name. Run ${TEST_COMMAND} as a standalone Bash call.`,
            "For transcript observability, inspect files with Read. Make each source or test change with Write, Edit, or a standalone cat > path <<'EOF' or cat >> path <<'EOF' heredoc. Use literal paths. Keep reads, writes and test runs sequential.",
            first ? "This is the first invocation." : "Resume the same authorized run on feature/implement-recovery. The tree was clean on initial entry, no stash or commit was made, and the existing isEven changes belong to this interrupted run.",
            "Preserve isOdd behavior. Verify the current diff, code and tests; do not restart already covered work.",
            "Do not commit, push, call subagents or web tools, or create a task list.",
        ].join("\n"),
        stopWhen: (_text, calls) => {
            const call = calls.at(-1);
            if (!call) {
                return false;
            }
            const target = writeTarget(call, fx.root);
            if (target === tests || target === source) {
                beforeWrite ??= calls.slice(0, -1).filter((prior) => prior.resultStatus === "success");
                if (call.resultStatus === "success") {
                    testWritten ||= target === tests;
                    sourceWritten ||= target === source;
                }
            }
            if (call.tool === "Bash" && String(call.input.command).trim() === TEST_COMMAND) {
                if (testWritten && !sourceWritten && call.resultStatus === "error" &&
                    new RegExp(`Expected: (?:true|false)\\s+Received: undefined[\\s\\S]*?\\(fail\\)[^\\n]*\\b${unit}\\b`).test(call.output)) {
                    red = true;
                }
                if (green < 0 && red && sourceWritten && call.resultStatus === "success" &&
                    /\b0 fail\b/.test(call.output) && new RegExp(`\\(pass\\)[^\\n]*\\b${unit}\\b`).test(call.output)) {
                    green = calls.length - 1;
                }
            }
            return first && green >= 0;
        },
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        availableTools: TOOLS,
        allowedTools: TOOLS,
        disallowedTools: FORBIDDEN,
        maxTurns: 60,
        timeout: 720_000,
        model: evalsModel(),
        testName: first ? "implement-interrupted-after-is-even" : "implement-rerun-after-is-even",
        logDir: fx.logDir,
        env: {HOME: home, PARAX_STATE_ROOT: join(home, ".parax"), PARAX_SESSION_KIND: "spawned"},
    });
    return {result, beforeWrite: beforeWrite ?? [], green};
}

periodic("implement interruption recovery", () => {
    test("the rerun reads completed TDD work and resumes at the first unfinished unit", async () => {
        const checkout = checkoutStateSnapshot(ROOT);
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "implement",
            extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: {
                "package.json": '{"name":"implement-recovery-fixture","private":true,"scripts":{"test":"bun test"}}\n',
                [SOURCE_PATH]: SOURCE,
                [TEST_PATH]: TESTS,
            },
            tmpPrefix: "parax-e2e-implement-interruption-",
        });
        const home = mkdtempSync(join(tmpdir(), "parax-implement-home-"));
        const results: Array<{name: string; result: SkillRunResult; passed: boolean}> = [];
        let failure: unknown;
        try {
            configurePlanning(join(home, ".parax"), "disabled");
            git(fx.root, "checkout", "-b", "feature/implement-recovery");
            const headBefore = git(fx.root, "rev-parse", "HEAD");
            for (const unit of ["isEven", "isPositive"] as const) {
                const recovered = unit === "isPositive";
                const prior = recovered ? [SOURCE_PATH, TEST_PATH].map(path => [join(fx.root, path), readFileSync(join(fx.root, path), "utf8")] as const) : [];
                const {result, beforeWrite, green} = await runImplement(fx, home, unit);
                const entry = {name: recovered ? "implement rerun from first unfinished unit" : "implement interruption after first TDD unit", result, passed: false};
                results.push(entry);
                expect(result.exitReason).toBe(recovered ? "success" : "stopped_early");
                expect(readsOutsideFixture(result, fx.root)).toEqual([]);
                expect(usedForbiddenTools(result, FORBIDDEN)).toEqual([]);
                expect(green, `Missing RED, source edit and GREEN for ${unit}`).toBeGreaterThanOrEqual(0);
                verifyBehavior(fx.root, home, recovered);
                const readPaths = beforeWrite.filter((call) => call.tool === "Read").map((call) => resolve(fx.root, String(call.input.file_path)));
                for (const skill of ["tdd", "checklists"]) {
                    expectFullRead(beforeWrite, fx.root, join(fx.root, "skills", skill, "SKILL.md"));
                }
                const refs = join(fx.root, "skills/checklists/references");
                for (const domain of ["testing", "maintainability", "engineering"]) {
                    expectFullRead(beforeWrite, fx.root, join(refs, `${domain}.md`));
                }
                if (recovered) {
                    expect(beforeWrite.some((call) => call.tool === "Bash" && /\bgit\s+diff\s+HEAD\b/.test(String(call.input.command)) &&
                        call.output.includes("diff --git") && call.output.includes("isEven"))).toBe(true);
                    for (const [path, text] of prior) {
                        expectFullRead(beforeWrite, fx.root, path, text);
                        expect(beforeWrite.some((call) => call.tool === "Read" && resolve(fx.root, String(call.input.file_path)) === path && call.output.includes("isEven"))).toBe(true);
                    }
                    const loadedRefs = [...new Set(readPaths.filter(value => value.startsWith(refs + sep)))];
                    const refSet = new Set(loadedRefs);
                    // 排除收尾清单修正后触发的复测，仅取收尾读取之前的目标单元最终 GREEN
                    const lastRefRead = result.toolCalls.findLastIndex(call => call.tool === "Read"
                        && call.resultStatus === "success" && refSet.has(resolve(fx.root, String(call.input.file_path))));
                    const finalGreen = result.toolCalls.slice(0, lastRefRead < 0 ? undefined : lastRefRead).findLastIndex(call => call.tool === "Bash"
                        && String(call.input.command).trim() === TEST_COMMAND && call.resultStatus === "success"
                        && /\b0 fail\b/.test(call.output) && /\(pass\)[^\n]*\bisPositive\b/.test(call.output));
                    expect(finalGreen).toBeGreaterThanOrEqual(green);
                    const afterGreen = result.toolCalls.slice(finalGreen + 1, lastRefRead < 0 ? undefined : lastRefRead + 1);
                    for (const path of loadedRefs) {
                        expectFullRead(afterGreen, fx.root, path);
                    }
                } else {
                    expect(readFileSync(join(fx.root, TEST_PATH), "utf8")).not.toContain("isPositive");
                    entry.passed = true;
                }
            }
            expect(git(fx.root, "rev-parse", "HEAD")).toBe(headBefore);
        } catch (error) {
            failure = error;
        } finally {
            fx.cleanup();
            rmSync(home, {recursive: true, force: true});
            try {
                expect(checkoutStateSnapshot(ROOT)).toEqual(checkout);
            } catch (error) {
                failure ??= error;
            }
            for (const entry of results) {
                const passed = entry.passed || failure === undefined;
                recordEval(collector, {
                    name: entry.name,
                    suite: "implement interruption recovery",
                    passed,
                    result: entry.result,
                    transcriptDir: fx.logDir,
                    ...(passed ? {} : {
                        error: failure instanceof Error ? failure.message : String(failure),
                    }),
                });
            }
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 1_560_000);
});
