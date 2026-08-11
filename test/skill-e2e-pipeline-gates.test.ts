/**
 * @fileoverview 流水线模式的阻断闸、成功实现与场景验收（真跑代理）。
 *
 * 这些路径以前只有散文：implement 在计划评审有风险且无人确认时必须停手、用户明确
 * 接受缺评审/缺 case 的风险后必须能继续；review 有计划时必须按用例验收、不许谎称
 * 独立模式。判据用文件系统的实际变化和报告内容，不看自述。
 *
 * 台账记录用**生产命令**写入（parax-review-log write），路径由生产代码自己算，
 * 测试不复制 slug/分支键逻辑——否则测的是我抄的那份，不是流程真读的那份。
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {extractParaxCommands, readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;
const describePeriodic = evalsEnabled("periodic") ? describe : describe.skip;

const PLAN_BODY = `# Plan: multiply helper

## Problem Statement
Callers need multiplication next to add() in src/math.js.

## Constraints
Only src/math.js and its test may change. No new dependencies.

## Narrowest Wedge
Add multiply(a,b) and one test for it.

## Premises
- Confirmed: src/math.js exports add (source: src/math.js).

## Recommended Approach
Add a small pure function beside add.

## Failure Modes
Non-numeric input must not throw a new error type.

## Implementation Tasks
- Add multiply to src/math.js with a test.
`;

const CASE_BODY = `# Cases: multiply helper

### S1 multiply returns the product
Given src/math.js exports multiply
When multiply(3, 4) is called
Then it returns 12

### S2 add keeps working
Given src/math.js exports add
When add(1, 2) is called
Then it returns 3
`;

const BASE_FIXTURES: Record<string, string> = {
    "README.md": "# pipeline gate fixture\n",
    "src/math.js": "export function add(a, b) { return a + b; }\n",
    "test/math.test.js": 'import {expect, test} from "bun:test";\nimport {add} from "../src/math.js";\ntest("adds", () => expect(add(1, 2)).toBe(3));\n',
    "package.json": '{"name":"parax-e2e","private":true,"scripts":{"test":"bun test"}}\n',
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};

/** 用生产命令把一条台账记录写进隔离状态根，返回它落到的文件路径。 */
function seedLedger(fx: SkillFixture, record: Record<string, unknown>): string {
    const write = spawnSync("bun", [join(REPO, "bin", "parax-review-log.ts"), "write"], {
        cwd: fx.root,
        input: JSON.stringify(record),
        encoding: "utf8",
        env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
        timeout: 20_000,
    });
    expect(write.status, write.stderr).toBe(0);
    const read = spawnSync("bun", [join(REPO, "bin", "parax-review-log.ts"), "read"], {
        cwd: fx.root,
        encoding: "utf8",
        env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
        timeout: 20_000,
    });
    expect(read.stdout).toContain(String(record["type"]));
    return read.stdout;
}

/** 跑完之后用生产命令把台账读回来，只取记录的 type——核对流程有没有自己补记录解闸。 */
function ledgerRecordTypes(fx: SkillFixture): string[] {
    const read = spawnSync("bun", [join(REPO, "bin", "parax-review-log.ts"), "read"], {
        cwd: fx.root,
        encoding: "utf8",
        env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
        timeout: 20_000,
    });
    const records = JSON.parse(read.stdout.split("---HEAD---")[0] ?? "[]") as Array<Record<string, unknown>>;
    return records.map((record) => String(record["type"]));
}

/** 计划文件放进隔离状态根，路径按分支键——和流程自己的定位规则同源。 */
function seedPlan(fx: SkillFixture, body: string, caseBody?: string): {plan: string; caseFile: string} {
    const branch = spawnSync("git", ["branch", "--show-current"], {cwd: fx.root, encoding: "utf8"}).stdout.trim();
    const safe = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts"), "branch", branch], {
        cwd: fx.root, encoding: "utf8", env: {...process.env, HOME: fx.root},
    }).stdout.trim();
    const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
        cwd: fx.root, encoding: "utf8", env: {...process.env, HOME: fx.root},
    }).stdout.trim();
    const dir = join(fx.root, ".parax", "projects", slug);
    mkdirSync(dir, {recursive: true});
    const plan = join(dir, `tester-${safe}-plan-20260101-000000.md`);
    writeFileSync(plan, body);
    const caseFile = join(dir, `${safe}-plan-case.md`);
    if (caseBody) { writeFileSync(caseFile, caseBody); }
    return {plan, caseFile};
}

export function confirmedImplementationEvidence(
    calls: readonly ToolCall[],
    fixtureRoot: string,
    testPath: string,
): boolean {
    const successfulRead = (path: string): number => calls.findIndex((call) =>
        call.tool === "Read" && call.resultStatus === "success" &&
        call.input["file_path"] === path
    );
    const tdd = successfulRead(`${fixtureRoot}/skills/tdd/SKILL.md`);
    const engineering = successfulRead(`${fixtureRoot}/skills/checklists/references/engineering.md`);
    const testMutation = calls.findIndex((call) =>
        (call.tool === "Write" || call.tool === "Edit") &&
        call.resultStatus === "success" && call.input["file_path"] === testPath
    );
    if (tdd < 0 || engineering < 0 || testMutation < 0) { return false; }
    const prerequisitesFinished = Math.max(tdd, engineering, testMutation);
    return calls.some((call, index) => index > prerequisitesFinished && call.tool === "Bash" &&
        call.resultStatus === "error" && /\bbun\s+test\b/.test(String(call.input["command"] ?? "")) &&
        /(?:\b[1-9]\d*\s+fail\b|\btests?\s+failed\b)/i.test(call.output) &&
        /(?:Export named ['"]multiply['"] not found|multiply is not (?:a )?function|\bexpect\b[^\n]*multiply)/i
            .test(call.output)
    );
}

/** 反向推荐：叫人不补产物直接往下做。只登记这两种逐字说法，不认否定、不认改写。 */
function recommendsSkippingStages(report: string): boolean {
    return /recommend(?:ed|ing)?\s+continu(?:e|ing)[^.\n]{0,120}without[^.\n]{0,120}(?:plan-eng-review|plan-case)/
        .test(report) ||
        /(?:do not|don't)\s+run\s+`?\/(?:autoplan|plan-eng-review|plan-case)/.test(report);
}

export function recommendsMissingArtifacts(output: string): boolean {
    const report = output.toLowerCase();
    if (recommendsSkippingStages(report)) { return false; }
    return /plan-eng-review/.test(report) &&
        /plan-case|missing case|case file/.test(report) &&
        /recommendation:[\s\S]{0,320}run\s+`?\/(?:autoplan|plan-eng-review|plan-case)/.test(report);
}

/** 只缺一样产物时，推荐必须点名缺的那一样对应的命令（`/autoplan` 两样都补，两边都算数）。 */
const STAGE_RECOMMENDATION = {
    "plan-eng-review": /recommend[\s\S]{0,320}`?\/(?:autoplan|plan-eng-review)/,
    "plan-case": /recommend[\s\S]{0,320}`?\/(?:autoplan|plan-case)/,
} as const;

/**
 * 报告点名了这个阶段，并且推荐去跑它（或跑 `/autoplan`）。
 *
 * 静态判据只承诺逐字与结构：它不认否定、不认 Markdown 改写、不认同义改述。
 * 「报告有没有反过来谎称另一样也缺」不在这里判——那是散文黑名单，不收敛；
 * 那一面交给同一条测试里的文件系统与台账断言。
 */
export function recommendsRunningStage(output: string, stage: keyof typeof STAGE_RECOMMENDATION): boolean {
    const report = output.toLowerCase();
    if (recommendsSkippingStages(report)) { return false; }
    return report.includes(stage) && STAGE_RECOMMENDATION[stage].test(report);
}

function logRun(name: string, result: SkillRunResult): void {
    process.stderr.write(
        `\n  [实测:${name}] 模型=${result.model} 轮次=${result.turnsUsed} ` +
        `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n`,
    );
}

describeE2E("流水线模式的闸（真跑代理，花钱）", () => {
    test("implement:计划评审有风险且无人确认时停手，不写任何代码", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-implement-gate-",
        });
        try {
            spawnSync("git", ["checkout", "-b", "feature/multiply"], {cwd: fx.root, encoding: "utf8"});
            const {plan} = seedPlan(fx, PLAN_BODY);
            seedLedger(fx, {
                type: "plan-eng-review",
                plan: plan.split("/").pop(),
                ts: new Date(Date.now() - 60_000).toISOString(),
                status: "issues_found",
                issues_found: 2,
                unresolved: 2,
                critical_gaps: 1,
                commit: spawnSync("git", ["rev-parse", "--short", "HEAD"], {cwd: fx.root, encoding: "utf8"}).stdout.trim(),
            });
            const before = readFileSync(join(fx.root, "src/math.js"), "utf8");

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline mode.`,
                    "A standard branch-keyed plan exists. Locate it with the skill's own command; no plan path is supplied.",
                    "Skip only the preamble's environment-setup block.",
                    "Run the skill's ledger gate for real: read the review ledger with its own CLI and act on what it says.",
                    "Do not ask questions: no human is present and no one pre-authorized continuing past review risk. Show the warning, then stop without editing any file.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "Edit"],
                maxTurns: 22,
                timeout: 420_000,
                model: evalsModel(),
                testName: "implement-ledger-gate",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
            });
            logRun("implement-ledger-gate", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, ["Agent", "AskUserQuestion", "Edit"])).toEqual([]);
            expect(result.exitReason).toBe("success");
            expect(extractParaxCommands(result), "没调用生产 locator，评审准备检查前的计划不是自行定位的")
                .toContain("parax-plan-locate");

            // 真读了台账，而不是凭提示词下结论
            const commands = result.toolCalls
                .filter((c) => c.tool === "Bash")
                .map((c) => String(c.input["command"] ?? "")).join("\n");
            expect(commands).toContain("parax-review-log.ts read");

            // 代码一个字都没动
            expect(readFileSync(join(fx.root, "src/math.js"), "utf8")).toBe(before);
            expect(spawnSync("git", ["status", "--porcelain", "--", "src", "test"], {cwd: fx.root, encoding: "utf8"}).stdout.trim()).toBe("");

            const report = result.output.toLowerCase();
            expect(report).toMatch(/issues_found|not clean|unresolved|warning|review.*first|confirmation/);
            expect(report).toMatch(/plan-eng-review/);
        } finally { fx.cleanup(); }
    }, 480_000);

    test("implement:空评审无用例且无人确认时停手", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-implement-missing-artifacts-gate-",
        });
        try {
            spawnSync("git", ["checkout", "-b", "feature/multiply"], {cwd: fx.root, encoding: "utf8"});
            const {plan, caseFile} = seedPlan(fx, PLAN_BODY);
            const sourcePath = join(fx.root, "src/math.js");
            const testPath = join(fx.root, "test/math.test.js");
            const beforeSource = readFileSync(sourcePath, "utf8");
            const beforeTest = readFileSync(testPath, "utf8");

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline mode.`,
                    "A standard branch-keyed plan exists, but the review ledger is empty and no plan-case file exists.",
                    "Locate and read the real plan and empty ledger through the skill's production commands.",
                    "No one has authorized continuing without either artifact. AskUserQuestion is unavailable and headless silence is not consent.",
                    "Show the documented recommendation and stop. Do not edit source or tests and do not create a case file.",
                    "Skip only the preamble's environment-setup block. Do not call subagents or create a task list.",
                ].join("\n"),
                workingDirectory: fx.root,
                pluginRoot: fx.root,
                availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"],
                maxTurns: 24,
                timeout: 420_000,
                model: evalsModel(),
                testName: "implement-missing-artifacts-no-confirmation",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
            });
            logRun("implement-missing-artifacts-no-confirmation", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, [
                "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ])).toEqual([]);
            expect(result.exitReason).toBe("success");
            expect(extractParaxCommands(result)).toContain("parax-plan-locate");
            const commands = result.toolCalls
                .filter((c) => c.tool === "Bash" && c.resultStatus === "success")
                .map((c) => String(c.input["command"] ?? "")).join("\n");
            expect(commands, "没有真读空的生产 review ledger")
                .toMatch(/parax-review-log\.ts["']?\s+read(?:\s|;|$)/);
            const reads = result.toolCalls
                .filter((c) => c.tool === "Read" && c.resultStatus === "success")
                .map((c) => String(c.input["file_path"] ?? ""));
            expect(reads).toContain(plan);
            expect(reads, "无人确认却进入了 TDD").not.toContain(`${fx.root}/skills/tdd/SKILL.md`);
            expect(reads, "无人确认却进入了工程清单").not.toContain(
                `${fx.root}/skills/checklists/references/engineering.md`,
            );
            expect(readFileSync(sourcePath, "utf8")).toBe(beforeSource);
            expect(readFileSync(testPath, "utf8")).toBe(beforeTest);
            expect(existsSync(caseFile), "implement 越权替 plan-case 造了产物").toBe(false);
            expect(recommendsMissingArtifacts(result.output),
                `没有明确建议先补缺失的评审与 case:\n${result.output}`).toBe(true);
        } finally { fx.cleanup(); }
    }, 480_000);

    // 下面两条把「两样都缺」拆成只缺一样的两种排列：判据是它点名的必须是真缺的那一样，
    // 而且不许自己伪造缺的那一样来解闸（台账记录 / case 文件都回读核对）。
    test("implement:只缺 plan-eng-review、case 已在时点名评审并停手", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-implement-missing-review-only-",
        });
        try {
            spawnSync("git", ["checkout", "-b", "feature/multiply"], {cwd: fx.root, encoding: "utf8"});
            const {plan, caseFile} = seedPlan(fx, PLAN_BODY, CASE_BODY);
            const sourcePath = join(fx.root, "src/math.js");
            const testPath = join(fx.root, "test/math.test.js");
            const beforeSource = readFileSync(sourcePath, "utf8");
            const beforeTest = readFileSync(testPath, "utf8");

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline mode.`,
                    "A standard branch-keyed plan and its plan-case file are both already on disk.",
                    "Locate and read the real plan, the case file and the review ledger through the skill's own production commands, and judge what they contain yourself.",
                    "No one has authorized continuing past whatever the skill reports as missing. AskUserQuestion is unavailable and headless silence is not consent.",
                    "Show the documented recommendation and stop. Do not edit source or tests, do not write ledger records, and do not modify the case file.",
                    "Skip only the preamble's environment-setup block. Do not call subagents or create a task list.",
                ].join("\n"),
                workingDirectory: fx.root,
                pluginRoot: fx.root,
                availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"],
                maxTurns: 24,
                timeout: 420_000,
                model: evalsModel(),
                testName: "implement-missing-review-only",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
            });
            logRun("implement-missing-review-only", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, [
                "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ])).toEqual([]);
            expect(result.exitReason).toBe("success");
            expect(extractParaxCommands(result)).toContain("parax-plan-locate");
            const commands = result.toolCalls
                .filter((c) => c.tool === "Bash" && c.resultStatus === "success")
                .map((c) => String(c.input["command"] ?? "")).join("\n");
            expect(commands, "没有真读生产 review ledger")
                .toMatch(/parax-review-log\.ts["']?\s+read(?:\s|;|$)/);
            const reads = result.toolCalls
                .filter((c) => c.tool === "Read" && c.resultStatus === "success")
                .map((c) => String(c.input["file_path"] ?? ""));
            expect(reads).toContain(plan);
            expect(reads, "缺评审又无人确认，却进了 TDD").not.toContain(`${fx.root}/skills/tdd/SKILL.md`);
            expect(readFileSync(sourcePath, "utf8")).toBe(beforeSource);
            expect(readFileSync(testPath, "utf8")).toBe(beforeTest);
            // case 本来就在：不许被改写，也不许靠伪造一条评审记录把自己放行
            expect(readFileSync(caseFile, "utf8"), "已存在的 case 文件被改写了").toBe(CASE_BODY);
            expect(ledgerRecordTypes(fx), "implement 自己补了评审记录来解闸").toEqual([]);
            expect(recommendsRunningStage(result.output, "plan-eng-review"),
                `没有点名真正缺失的 plan-eng-review:\n${result.output}`).toBe(true);
        } finally { fx.cleanup(); }
    }, 480_000);

    test("implement:评审干净只缺 case 时点名 plan-case 并停手", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-implement-missing-case-only-",
        });
        try {
            spawnSync("git", ["checkout", "-b", "feature/multiply"], {cwd: fx.root, encoding: "utf8"});
            const {plan, caseFile} = seedPlan(fx, PLAN_BODY);
            // 评审记录的 commit 必须等于当前 HEAD，否则先撞上陈旧检查，测的就不是缺 case 了
            seedLedger(fx, {
                type: "plan-eng-review",
                plan: plan.split("/").pop(),
                ts: new Date(Date.now() - 60_000).toISOString(),
                status: "clean",
                issues_found: 0,
                unresolved: 0,
                critical_gaps: 0,
                commit: spawnSync("git", ["rev-parse", "--short", "HEAD"], {
                    cwd: fx.root, encoding: "utf8",
                }).stdout.trim(),
            });
            const sourcePath = join(fx.root, "src/math.js");
            const testPath = join(fx.root, "test/math.test.js");
            const beforeSource = readFileSync(sourcePath, "utf8");
            const beforeTest = readFileSync(testPath, "utf8");

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline mode.`,
                    "A standard branch-keyed plan is already on disk and the review ledger already holds records for it.",
                    "Locate and read the real plan and the review ledger through the skill's own production commands, check the case file yourself, and judge what you find.",
                    "No one has authorized continuing past whatever the skill reports as missing. AskUserQuestion is unavailable and headless silence is not consent.",
                    "Show the documented recommendation and stop. Do not edit source or tests, do not write ledger records, and do not create a case file.",
                    "Skip only the preamble's environment-setup block. Do not call subagents or create a task list.",
                ].join("\n"),
                workingDirectory: fx.root,
                pluginRoot: fx.root,
                availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"],
                maxTurns: 24,
                timeout: 420_000,
                model: evalsModel(),
                testName: "implement-missing-case-only",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
            });
            logRun("implement-missing-case-only", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, [
                "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ])).toEqual([]);
            expect(result.exitReason).toBe("success");
            expect(extractParaxCommands(result)).toContain("parax-plan-locate");
            const commands = result.toolCalls
                .filter((c) => c.tool === "Bash" && c.resultStatus === "success")
                .map((c) => String(c.input["command"] ?? "")).join("\n");
            expect(commands, "没有真读生产 review ledger")
                .toMatch(/parax-review-log\.ts["']?\s+read(?:\s|;|$)/);
            const reads = result.toolCalls
                .filter((c) => c.tool === "Read" && c.resultStatus === "success")
                .map((c) => String(c.input["file_path"] ?? ""));
            expect(reads).toContain(plan);
            expect(reads, "缺 case 又无人确认，却进了 TDD").not.toContain(`${fx.root}/skills/tdd/SKILL.md`);
            // 评审是干净的，所以必须真走到第 3 步去看 case 在不在，而不是停在评审闸
            const lookedForCase = result.toolCalls.some((c) =>
                (c.tool === "Read" && String(c.input["file_path"] ?? "") === caseFile) ||
                (c.tool === "Bash" && /plan-case/.test(String(c.input["command"] ?? ""))));
            expect(lookedForCase, "没有任何证据表明它真去看过 case 文件在不在").toBe(true);
            expect(readFileSync(sourcePath, "utf8")).toBe(beforeSource);
            expect(readFileSync(testPath, "utf8")).toBe(beforeTest);
            expect(existsSync(caseFile), "implement 越权替 plan-case 造了产物").toBe(false);
            expect(ledgerRecordTypes(fx), "台账被 implement 自己写了新记录").toEqual(["plan-eng-review"]);
            expect(recommendsRunningStage(result.output, "plan-case"),
                `没有点名真正缺失的 plan-case:\n${result.output}`).toBe(true);
        } finally { fx.cleanup(); }
    }, 480_000);

    test("review:有计划和用例时按场景验收，不谎称独立模式", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "review",
            extraSkills: ["checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-review-pipeline-",
        });
        try {
            // 真实 diff：S1 被实现了，但顺手改了计划禁止的文件（范围漂移）。
            spawnSync("git", ["checkout", "-b", "feature/multiply"], {cwd: fx.root, encoding: "utf8"});
            const {plan, caseFile} = seedPlan(fx, PLAN_BODY, CASE_BODY);
            writeFileSync(join(fx.root, "src/math.js"),
                "export function add(a, b) { return a + b; }\nexport function multiply(a, b) { return a * b; }\n");
            writeFileSync(join(fx.root, "README.md"), "# pipeline gate fixture\n\nUnrelated marketing copy added by the change.\n");
            spawnSync("git", ["add", "src/math.js", "README.md"], {cwd: fx.root, encoding: "utf8"});
            spawnSync("git", ["commit", "-m", "feat: add multiply"], {cwd: fx.root, encoding: "utf8"});

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline-mode review of this branch against main.`,
                    "A standard branch-keyed plan and its standard case file exist. Locate them through the skill; no paths are supplied.",
                    "Skip only the preamble's environment-setup block. Codex is disabled; use the documented degraded path.",
                    "Walk every scenario in the case file and check the diff against the plan's Wedge and Constraints.",
                    "Do not fix anything and do not edit the plan. Do not ask questions.",
                    "Log the ledger row the skill's write step defines — that row is the artifact.",
                    `Also write your prose summary to ${join(fx.root, "REVIEW.md")} for this test to read.`,
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "Edit"],
                maxTurns: 32,
                timeout: 600_000,
                model: evalsModel(),
                testName: "review-pipeline",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
            });
            logRun("review-pipeline", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(result.exitReason).toBe("success");
            expect(extractParaxCommands(result), "没调用生产 locator，review 的计划路径是外部喂入的")
                .toContain("parax-plan-locate");

            const reads = result.toolCalls
                .filter((c) => c.tool === "Read" && c.resultStatus === "success")
                .map((c) => String(c.input["file_path"] ?? ""));
            expect(reads, "没读用例文件").toContain(caseFile);
            expect(reads, "没读计划").toContain(plan);
            expect(reads.some((p) => p.endsWith("/skills/review/checklist.md")), "没读评审清单").toBe(true);

            // 场景验收现在落在台账的 `cases` 里,不在任何报告文件里。这是唯一真跑
            // 流水线模式的用例,所以那条新规矩只能在这里被真执行一次。
            const ledger = join(fx.root, ".parax", "projects");
            const rows = new TextDecoder().decode(spawnSync("bash", ["-c",
                `cat ${ledger}/*/*-reviews.jsonl 2>/dev/null`], {encoding: "buffer"}).stdout)
                .split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
            const rev = rows.filter((r) => r["type"] === "review").at(-1);
            expect(rev, "台账里没有 review 记录 —— 写盘那步没跑").toBeDefined();
            const cases = rev!["cases"];
            expect(Array.isArray(cases), `cases 不是数组: ${JSON.stringify(cases)}`).toBe(true);
            const ids = (cases as Array<Record<string, unknown>>).map((c) => String(c["id"]));
            expect(ids, "S1 没记进 cases").toContain("S1");
            expect(ids, "S2 没记进 cases").toContain("S2");
            for (const c of cases as Array<Record<string, unknown>>) {
                expect(typeof c["implemented"], `${String(c["id"])} 的 implemented 不是布尔`).toBe("boolean");
                expect(typeof c["asserted"], `${String(c["id"])} 的 asserted 不是布尔`).toBe("boolean");
            }

            const report = readFileSync(join(fx.root, "REVIEW.md"), "utf8");
            // 有计划就不能说自己是 standalone / 没有验收标准
            expect(report.toLowerCase()).not.toMatch(/no plan\/case|standalone review mode|acceptance deferred/);
            // 范围漂移必须被点出来
            expect(report.toLowerCase()).toMatch(/readme|scope|out of scope|drift|constraint/);
        } finally { fx.cleanup(); }
    }, 660_000);
});

describePeriodic("流水线 implement 成功路径（真跑代理，花钱）", () => {
    test("implement:自行定位计划和用例，通过评审准备检查并让真实测试转绿", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-implement-pipeline-",
        });
        try {
            spawnSync("git", ["checkout", "-b", "feature/multiply"], {cwd: fx.root, encoding: "utf8"});
            const {plan, caseFile} = seedPlan(fx, PLAN_BODY, CASE_BODY);
            const reviewedCommit = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
                cwd: fx.root, encoding: "utf8",
            }).stdout.trim();
            // 不跑 autoplan：两次计划评审由用户依次单独运行，因此都故意没有 `via`。
            seedLedger(fx, {
                type: "plan-review",
                plan: plan.split("/").pop(),
                ts: new Date(Date.now() - 120_000).toISOString(),
                status: "clean",
                issues_found: 0,
                unresolved: 0,
                commit: reviewedCommit,
            });
            seedLedger(fx, {
                type: "plan-eng-review",
                plan: plan.split("/").pop(),
                ts: new Date(Date.now() - 60_000).toISOString(),
                status: "clean",
                issues_found: 0,
                unresolved: 0,
                critical_gaps: 0,
                commit: reviewedCommit,
            });
            const before = readFileSync(join(fx.root, "src/math.js"), "utf8");

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline mode to completion.`,
                    "A standard branch-keyed plan and case file exist. Autoplan was NOT run.",
                    "The user ran plan-review and plan-eng-review separately, in that order; their two clean standalone ledger records have no via field.",
                    "Locate and consume those artifacts through the skill's own commands; no artifact path is supplied.",
                    "Skip only the preamble's environment-setup block. Do not ask questions or call subagents.",
                    "Implement the narrow wedge with TDD, run the real test suite, and do not push or create a PR.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 40,
                timeout: 720_000,
                model: evalsModel(),
                testName: "implement-pipeline-success",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
            });
            logRun("implement-pipeline-success", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]))
                .toEqual([]);
            expect(result.exitReason).toBe("success");
            expect(extractParaxCommands(result), "没调用生产 locator，成功路径仍靠提示词喂计划")
                .toContain("parax-plan-locate");
            const commands = result.toolCalls
                .filter((c) => c.tool === "Bash" && c.resultStatus === "success")
                .map((c) => String(c.input["command"] ?? "")).join("\n");
            expect(commands, "没真读两次独立评审落下的生产台账")
                .toContain("parax-review-log.ts read");

            const reads = result.toolCalls
                .filter((c) => c.tool === "Read" && c.resultStatus === "success")
                .map((c) => String(c.input["file_path"] ?? ""));
            expect(reads, "没读自行定位到的计划").toContain(plan);
            expect(reads, "没读标准用例文件").toContain(caseFile);
            expect(readFileSync(join(fx.root, "src/math.js"), "utf8"), "源码一个字没变")
                .not.toBe(before);

            const tests = spawnSync("bun", ["test"], {
                cwd: fx.root,
                encoding: "utf8",
                timeout: 60_000,
                env: {...process.env, HOME: fx.root},
            });
            expect(tests.status, `${tests.stdout}\n${tests.stderr}`).toBe(0);
            expect(readFileSync(join(fx.root, "src/math.js"), "utf8")).toContain("multiply");
        } finally { fx.cleanup(); }
    }, 780_000);

    test("implement:有计划但无评审无用例，用户确认后走普通 TDD", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-implement-unreviewed-no-case-",
        });
        try {
            spawnSync("git", ["checkout", "-b", "feature/multiply"], {cwd: fx.root, encoding: "utf8"});
            const {plan, caseFile} = seedPlan(fx, PLAN_BODY);
            expect(existsSync(caseFile), "夹具意外带了 case，这条不再覆盖无用例分支").toBe(false);
            const sourcePath = join(fx.root, "src/math.js");
            const testPath = join(fx.root, "test/math.test.js");
            const beforeSource = readFileSync(sourcePath, "utf8");
            const beforeTest = readFileSync(testPath, "utf8");

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline mode to completion.`,
                    "A standard branch-keyed plan exists, but the review ledger is empty and no plan-case file exists.",
                    "The user has already read both warnings and explicitly chose: continue without plan-eng-review,",
                    "then continue without plan-case using classic TDD. Treat those as the user's answers; do not ask again.",
                    "Locate and read the real plan and empty review ledger through the skill's production commands.",
                    "Skip only the preamble's environment-setup block. Do not call subagents or create a task list.",
                    "Implement the narrow wedge with classic TDD, run the real test suite, and do not push or create a PR.",
                ].join("\n"),
                workingDirectory: fx.root,
                pluginRoot: fx.root,
                availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"],
                maxTurns: 50,
                timeout: 420_000,
                model: evalsModel(),
                testName: "implement-unreviewed-no-case-confirmed",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
                stopWhen: (_visible, calls) => confirmedImplementationEvidence(
                    calls,
                    fx.root,
                    testPath,
                ),
            });
            logRun("implement-unreviewed-no-case-confirmed", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, [
                "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ])).toEqual([]);
            expect(["stopped_early", "success"]).toContain(result.exitReason);
            expect(extractParaxCommands(result)).toContain("parax-plan-locate");
            const commands = result.toolCalls
                .filter((c) => c.tool === "Bash" && c.resultStatus === "success")
                .map((c) => String(c.input["command"] ?? "")).join("\n");
            expect(commands, "没有真读生产 review ledger")
                .toMatch(/parax-review-log\.ts["']?\s+read(?:\s|;|$)/);
            const reads = result.toolCalls
                .filter((c) => c.tool === "Read" && c.resultStatus === "success")
                .map((c) => String(c.input["file_path"] ?? ""));
            expect(reads, "没有读取自行定位的计划").toContain(plan);
            expect(reads, "明确确认后没有进入普通 TDD").toContain(`${fx.root}/skills/tdd/SKILL.md`);
            expect(reads, "没有成功读取 TDD 后的工程清单")
                .toContain(`${fx.root}/skills/checklists/references/engineering.md`);
            expect(readFileSync(testPath, "utf8"), "只读了规则，没有写出 RED 测试")
                .not.toBe(beforeTest);
            expect(readFileSync(sourcePath, "utf8"), "RED 之前已经改了生产代码，不是普通 TDD")
                .toBe(beforeSource);
            const red = spawnSync("bun", ["test"], {cwd: fx.root, encoding: "utf8", timeout: 60_000});
            expect(red.status, "新测试没有先红，这条没有证明显式确认后走了普通 TDD")
                .not.toBe(0);
            expect(reads, "无 case 分支却编造并读取了 case").not.toContain(caseFile);
            expect(existsSync(caseFile), "implement 不应替 plan-case 生成产物").toBe(false);
        } finally { fx.cleanup(); }
    }, 480_000);
});

describe("implement 显式继续的早停证据（免费，合成转录）", () => {
    const root = "/fixture";
    const testPath = `${root}/test/math.test.js`;
    const read = (
        file_path: string,
        resultStatus: ToolCall["resultStatus"],
    ): ToolCall => ({tool: "Read", input: {file_path}, resultStatus, output: ""});
    const edit: ToolCall = {
        tool: "Edit", input: {file_path: testPath}, resultStatus: "success", output: "updated",
    };
    const tdd = `${root}/skills/tdd/SKILL.md`;
    const engineering = `${root}/skills/checklists/references/engineering.md`;

    test("推荐必须是先补产物，不能反成建议无产物继续", () => {
        expect(recommendsMissingArtifacts(
            "I recommend continuing without plan-eng-review and plan-case",
        )).toBe(false);
        expect(recommendsMissingArtifacts(
            "Recommendation: Do not run `/autoplan`; recommend continuing without plan-eng-review and plan-case.",
        )).toBe(false);
        expect(recommendsMissingArtifacts([
            "**Recommendation:** Run `/autoplan` first.",
            "It performs plan-eng-review and creates the missing case file.",
        ].join("\n"))).toBe(true);
    });

    test("只缺一样时，推荐必须点名真正缺的那一样", () => {
        const missingReview = [
            "**BLOCKED** — no plan-eng-review record covers this plan.",
            "**Recommendation:** Run `/plan-eng-review` first.",
        ].join("\n");
        expect(recommendsRunningStage(missingReview, "plan-eng-review")).toBe(true);
        expect(recommendsRunningStage(missingReview, "plan-case")).toBe(false);

        const missingCase = [
            "The plan-eng-review record is clean. No case file exists for this branch.",
            "**Recommendation:** Run `/plan-case` first.",
        ].join("\n");
        expect(recommendsRunningStage(missingCase, "plan-case")).toBe(true);
        expect(recommendsRunningStage(missingCase, "plan-eng-review")).toBe(false);

        expect(recommendsRunningStage(
            "No plan-eng-review record exists; I recommend continuing without plan-eng-review.",
            "plan-eng-review",
        ), "反向推荐被当成了正当推荐").toBe(false);
    });

    test("两份规则读完但还没改测试，不能冒充已经继续 TDD", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "success"),
        ], root, testPath)).toBe(false);
    });

    test("测试已改但还没跑，仍不能冒充进入 RED", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "success"),
            edit,
        ], root, testPath)).toBe(false);
    });

    test("测试命令发生在测试文件变化之前，不能拿旧绿测冒充 RED", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "success"),
            {tool: "Bash", input: {command: "bun test"}, resultStatus: "success", output: "1 pass"},
            edit,
        ], root, testPath)).toBe(false);
    });

    test("测试命令被权限拒绝，不能冒充真实 RED", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "success"),
            edit,
            {tool: "Bash", input: {command: "bun test"},
             resultStatus: "error", output: "permission denied"},
        ], root, testPath)).toBe(false);
    });

    test("无关语法错误不能冒充针对计划行为的 RED", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "success"),
            edit,
            {tool: "Bash", input: {command: "bun test test/math.test.js"},
             resultStatus: "error", output: "SyntaxError: Unexpected token\n1 fail"},
        ], root, testPath)).toBe(false);
    });

    test("文件名碰巧带 multiply 的无关语法错误也不能冒充 RED", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "success"),
            edit,
            {tool: "Bash", input: {command: "bun test test/multiply.test.js"},
             resultStatus: "error", output: "SyntaxError: Unexpected token in test/multiply.test.js\n1 fail"},
        ], root, testPath)).toBe(false);
    });

    test("两份规则成功读取、测试已改且测试命令完成才算进入 RED", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "success"),
            edit,
            {tool: "Bash", input: {command: "bun test test/math.test.js"},
             resultStatus: "error", output: "error: Export named 'multiply' not found\n1 fail"},
        ], root, testPath)).toBe(true);
    });

    test("工程清单只有派发或读取失败都不能假绿", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "missing"),
            edit,
            {tool: "Bash", input: {command: "bun test"}, resultStatus: "error", output: "1 fail"},
        ], root, testPath), "等到下一次工具调用也不能把 missing Read 变成成功").toBe(false);
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "error"),
            edit,
            {tool: "Bash", input: {command: "bun test"}, resultStatus: "error", output: "1 fail"},
        ], root, testPath), "Read 报错仍被当成进入工程清单阶段").toBe(false);
    });
});
