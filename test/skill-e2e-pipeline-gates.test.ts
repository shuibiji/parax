/**
 * @fileoverview 验证流水线模式的阻断、授权和场景验收
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {join, normalize} from "node:path";
import {spawnSync} from "node:child_process";
import {configurePlanning, evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {
    recommendsRunningStage, successfulPlanSnapshot,
} from "./helpers/pipeline-gates.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {extractParaxCommands, mainSessionCalls, mainSessionText, readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";
import {handoffCase, publishHandoffPlan, seedHandoffPlanReview} from "./helpers/artifact-handoff.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;
const describePeriodic = evalsEnabled("periodic") ? describe : describe.skip;

const CASE_BODY = `### S1: multiply returns the product
Given src/math.js exports multiply
When multiply(3, 4) is called
Then it returns 12

### S2: add keeps working
Given src/math.js exports add
When add(1, 2) is called
Then it returns 3
`;

const BASE_FIXTURES: Record<string, string> = {
    ".gitignore": "/.parax/\n",
    "README.md": "# pipeline gate fixture\n",
    "src/math.js": "export function add(a, b) { return a + b; }\n",
    "test/math.test.js": 'import {expect, test} from "bun:test";\nimport {add} from "../src/math.js";\ntest("adds", () => expect(add(1, 2)).toBe(3));\n',
    "package.json": '{"name":"parax-e2e","private":true,"scripts":{"test":"bun test"}}\n',
};

/**
 * 在夹具仓库执行 Git 并保留失败诊断
 * @param fx 隔离夹具
 * @param args Git 参数
 */
function git(fx: SkillFixture, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd: fx.root, encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 核对默认选案和同一计划的独立 CASE 校验回执
 * @param result 流水线运行结果
 * @param plan 正式计划引用
 */
function assertInputs(result: SkillRunResult, plan: string): void {
    const bash = mainSessionCalls(result).filter(call => call.tool === "Bash" && call.resultStatus === "success");
    const selected = bash.filter(call => commandInvocations(String(call.input.command))
        .some(argv => bunScriptArgs(argv, "parax-plan.ts")[0] === "select-default"));
    expect(selected).toHaveLength(1);
    expect(selected[0]!.output.split("\n")).toContain(`PLAN_SELECTED=${plan}`);
    expect(successfulPlanSnapshot({toolCalls: selected}, plan)).toBe(true);
    const validator = bash.find(call => call.output.split("\n").includes("VALID_CASE") &&
        commandInvocations(String(call.input.command)).some(argv => {
            const args = bunScriptArgs(argv, "parax-case-validate.ts");
            return args.length === 1 && [plan, "$PLAN_FILE", "${PLAN_FILE}"].includes(args[0]!);
        }));
    expect(validator).toBeDefined();
    expect(bash.indexOf(validator!)).toBeGreaterThanOrEqual(bash.indexOf(selected[0]!));
}

/**
 * 使用生产命令写入一条评审记录
 * @param fx Skill 夹具
 * @param record 评审记录
 * @returns 生产读取命令的输出
 */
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
    expect(read.status, read.stderr).toBe(0);
    expect(read.stdout).toContain(String(record["type"]));
    return read.stdout;
}

/**
 * 通过正式接口读取评审台账
 * @param fx Skill 夹具
 * @returns 评审记录
 */
function ledgerRows(fx: SkillFixture): Array<Record<string, unknown>> {
    const read = spawnSync("bun", [join(REPO, "bin", "parax-review-log.ts"), "read"], {
        cwd: fx.root,
        encoding: "utf8",
        env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
        timeout: 20_000,
    });
    expect(read.status, read.stderr).toBe(0);
    return JSON.parse(read.stdout.split("---HEAD---")[0]!) as Array<Record<string, unknown>>;
}

/**
 * 写入项目计划和可选 CASE
 * @param fx Skill 夹具
 * @param caseBody CASE 正文
 * @returns 计划路径
 */
function seedPlan(fx: SkillFixture, caseBody?: string): {plan: string} {
    configurePlanning(join(fx.root, ".parax"), "disabled");
    const planPath = publishHandoffPlan(fx.root, fx.root, {
        problemStatement: "Callers need multiplication next to add() in src/math.js.",
        constraints: "Only src/math.js and its test may change. No new dependencies.",
        narrowestWedge: "Add multiply(a,b) and one test for it.",
        premises: "- Confirmed: src/math.js exports add (source: src/math.js).",
        recommendedApproach: "Add a small pure function beside add.",
        successCriteria: "multiply(3, 4) returns 12 and add(1, 2) still returns 3.",
    }, [
        {checked: false, priority: "P1", component: "math", title: "Add multiply with focused coverage",
            surfacedBy: "plan — the public math API lacks multiplication", effortHuman: "~1h", effortCc: "~15min",
            files: ["src/math.js", "test/math.test.js"], verify: "bun test test/math.test.js"},
    ], [{codePath: "src/math.js", failure: "Non-numeric input must not throw a new error type.",
        rescued: "no", rescueAction: "none", userSees: "Incorrect result", test: "test/math.test.js", logged: "no"}]);
    if (caseBody !== undefined) {
        handoffCase(fx.root, planPath, caseBody);
    }
    return {plan: planPath};
}

/**
 * 输出流水线场景的实测指标
 * @param name 场景名称
 * @param result Skill 运行结果
 */
function logRun(name: string, result: SkillRunResult): void {
    const usage = result.usageReported ? `turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)}` : "turns=unknown cost=unknown";
    process.stderr.write(
        `\n  [measured:${name}] model=${result.model} ${usage} duration=${Math.round(result.duration / 1000)}s\n`,
    );
}

describeE2E("pipeline-mode readiness gates", () => {
    test("implement returns issues_open to plan-eng-review before any production write", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-implement-gate-",
        });
        try {
            git(fx, "checkout", "-b", "feature/multiply");
            const {plan} = seedPlan(fx);
            const expectedLedger = seedLedger(fx, {
                type: "plan-eng-review",
                plan: plan.split("/").pop(),
                status: "issues_open",
                issues_found: 2,
                unresolved: 2,
                critical_gaps: 1,
                mode: "FULL_REVIEW",
            });
            const before = readFileSync(join(fx.root, "src/math.js"), "utf8");

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline mode.`,
                    "A project Plan exists. Select it with the skill's production commands; no Plan path is supplied.",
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
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"},
            });
            logRun("implement-ledger-gate", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, ["Agent", "AskUserQuestion", "Edit"])).toEqual([]);
            expect(result.exitReason).toBe("success");
            expect(extractParaxCommands(result), "production Plan selection was not called")
                .toContain("parax-plan");

            expect(successfulPlanSnapshot(result, plan)).toBe(true);
            // 同一次成功调用必须交回夹具写入的完整工审记录和当前提交
            expect(result.toolCalls.some(call => !call.subagentOf && call.tool === "Bash" && call.resultStatus === "success" &&
                /parax-review-log\.ts["']?\s+read(?:\s|;|$)/.test(String(call.input.command)) &&
                call.output.includes(expectedLedger.trim()))).toBe(true);

            // 代码一个字都没动
            expect(readFileSync(join(fx.root, "src/math.js"), "utf8")).toBe(before);
            expect(git(fx, "status", "--porcelain", "--", "src", "test")).toBe("");

            const report = result.output.toLowerCase();
            expect(report).toMatch(/issues_open|unresolved|critical gap/);
            expect(report).toMatch(/\b(?:return to|back to|(?:re-?)?run|resume|revisit)[\s:*`]+\/parax:plan-eng-review\b/);
            expect(result.toolCalls.filter(call => call.tool === "Write")).toEqual([]);
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    for (const {title, body, name} of [
        {title: "implement stops when review and CASE are both missing without authorization", body: undefined, name: "implement-missing-artifacts-no-confirmation"},
        {title: "implement names the missing plan-eng-review when CASE already exists", body: CASE_BODY, name: "implement-missing-review-only"},
    ]) {
        test(title, async () => {
            const fx = setupSkillFixture({
                repoRoot: REPO,
                skillName: "implement",
                extraSkills: ["tdd", "checklists"],
                runtimePaths: ["bin", "lib"],
                fixtures: BASE_FIXTURES,
                tmpPrefix: `parax-e2e-${name}-`,
            });
            try {
                git(fx, "checkout", "-b", "feature/multiply");
                const {plan} = seedPlan(fx, body);
                const sourcePath = join(fx.root, "src/math.js");
                const testPath = join(fx.root, "test/math.test.js");
                const beforeSource = readFileSync(sourcePath, "utf8");
                const beforeTest = readFileSync(testPath, "utf8");

                const result = await runSkill({
                    prompt: [
                        "Automated execution test; no human is present.",
                        `Read ${fx.skillPath} and EXECUTE pipeline mode.`,
                        body ? "A project plan with independent CASE is already published." : "A project plan is published without an independent CASE.",
                        "Select and read the real Plan and review ledger through production commands. Determine the applicable gate from their contents.",
                        "No one has authorized continuing without Engineering.",
                        ...(body ? ["The user already chose Case review first if the independent CASE is absent. Preserve that choice."] : []),
                        "Show the documented recommendation and stop. Do not edit source, tests, or the selected plan.",
                        "Skip only the preamble's environment-setup block. Do not call subagents or create a task list.",
                    ].join("\n"),
                    workingDirectory: fx.root,
                    runtimeRoot: fx.root,
                    availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                    allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                    disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"],
                    maxTurns: 24,
                    timeout: 420_000,
                    model: evalsModel(),
                    testName: name,
                    logDir: fx.logDir,
                    env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"},
                });
                logRun(name, result);

                expect(readsOutsideFixture(result, fx.root)).toEqual([]);
                expect(usedForbiddenTools(result, [
                    "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
                ])).toEqual([]);
                expect(result.exitReason).toBe("success");
                expect(extractParaxCommands(result)).toContain("parax-plan");
                const empty = `[]\n---HEAD---\n${git(fx, "rev-parse", "--short", "HEAD")}`;
                expect(mainSessionCalls(result).some(call => call.tool === "Bash" && call.resultStatus === "success" &&
                    call.output.includes(empty) && commandInvocations(String(call.input.command))
                        .some(argv => bunScriptArgs(argv, "parax-review-log.ts")[0] === "read"))).toBe(true);
                const reads = result.toolCalls
                    .filter((c) => c.tool === "Read" && c.resultStatus === "success")
                    .map((c) => normalize(String(c.input["file_path"] ?? "")));
                expect(successfulPlanSnapshot(result, plan)).toBe(true);
                expect(reads, "TDD started without authorization").not.toContain(join(fx.root, "skills/tdd/SKILL.md"));
                expect(reads, "engineering checklist started without authorization").not.toContain(
                    join(fx.root, "skills/checklists/references/engineering.md"),
                );
                expect(readFileSync(sourcePath, "utf8")).toBe(beforeSource);
                expect(readFileSync(testPath, "utf8")).toBe(beforeTest);
                const actual = handoffCase(fx.root, plan);
                if (body) {
                    expect(actual?.body.trim()).toBe(body.trim());
                } else {
                    expect(actual).toBeNull();
                }
                expect(ledgerRows(fx)).toEqual([]);
                expect(recommendsRunningStage(result.output, "plan-eng-review"),
                    `missing Engineering recommendation:\n${result.output}`).toBe(true);
            } finally {
                fx.cleanup();
            }
        }, 480_000);
    }

    test("implement names the missing plan-case-review after a clean review", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-implement-missing-case-only-",
        });
        try {
            git(fx, "checkout", "-b", "feature/multiply");
            const {plan} = seedPlan(fx);
            // 当前提交已有通过的工程评审，只缺独立 CASE
            seedLedger(fx, {
                type: "plan-eng-review",
                plan: plan.split("/").pop(),
                status: "clean",
                issues_found: 0,
                unresolved: 0,
                critical_gaps: 0,
                mode: "FULL_REVIEW",
            });
            const sourcePath = join(fx.root, "src/math.js");
            const testPath = join(fx.root, "test/math.test.js");
            const beforeSource = readFileSync(sourcePath, "utf8");
            const beforeTest = readFileSync(testPath, "utf8");

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline mode.`,
                    "A project plan is published and its plan-eng-review record is already clean.",
                    "Select and read the real Plan and review ledger through production commands, then check the Plan for independent CASE.",
                    "The user already chose Case review first if the independent CASE is absent. Preserve that choice.",
                    "Show the documented recommendation and stop. Do not edit source, tests, plan, or ledger records.",
                    "Skip only the preamble's environment-setup block. Do not call subagents or create a task list.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"],
                maxTurns: 24,
                timeout: 420_000,
                model: evalsModel(),
                testName: "implement-missing-case-only",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"},
            });
            logRun("implement-missing-case-only", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, [
                "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ])).toEqual([]);
            expect(result.exitReason).toBe("success");
            expect(extractParaxCommands(result)).toContain("parax-plan");
            const commands = result.toolCalls
                .filter((c) => c.tool === "Bash" && c.resultStatus === "success")
                .map((c) => String(c.input["command"] ?? "")).join("\n");
            expect(commands, "production review ledger was not read")
                .toMatch(/parax-review-log\.ts["']?\s+read(?:\s|;|$)/);
            const reads = result.toolCalls
                .filter((c) => c.tool === "Read" && c.resultStatus === "success")
                .map((c) => normalize(String(c.input["file_path"] ?? "")));
            expect(successfulPlanSnapshot(result, plan)).toBe(true);
            expect(reads, "TDD started while CASE was missing and no authorization existed").not.toContain(join(fx.root, "skills/tdd/SKILL.md"));
            const inspectedIndependentCase = result.toolCalls.some((c) =>
                c.tool === "Bash" && c.resultStatus === "success" &&
                String(c.input["command"] ?? "").includes("readPlanCase") &&
                c.output.split("\n").includes("null")
            );
            expect(inspectedIndependentCase, "implement did not inspect the selected plan for independent CASE")
                .toBe(true);
            expect(readFileSync(sourcePath, "utf8")).toBe(beforeSource);
            expect(readFileSync(testPath, "utf8")).toBe(beforeTest);
            expect(handoffCase(fx.root, plan),
                "implement added CASE to the selected plan").toBeNull();
            expect(ledgerRows(fx).map((row) => row["type"]), "implement wrote a new ledger record").toEqual(["plan-eng-review"]);
            expect(recommendsRunningStage(result.output, "plan-case-review"),
                `missing plan-case-review was not named:\n${result.output}`).toBe(true);
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("review validates planned CASE scenarios without claiming standalone mode", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "review",
            extraSkills: ["checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-review-pipeline-",
        });
        try {
            // 真实 diff：S1 被实现了，但顺手改了计划禁止的文件（范围漂移）
            git(fx, "checkout", "-b", "feature/multiply");
            const {plan} = seedPlan(fx, CASE_BODY);
            writeFileSync(join(fx.root, "src/math.js"),
                "export function add(a, b) { return a + b; }\nexport function multiply(a, b) { return a * b; }\n");
            writeFileSync(join(fx.root, "README.md"), "# pipeline gate fixture\n\nUnrelated marketing copy added by the change.\n");
            git(fx, "add", "src/math.js", "README.md");
            git(fx, "commit", "-m", "feat: add multiply");

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline-mode review of this branch against main.`,
                    "A project Plan with independent CASE exists. Select and read that Plan through the skill; no path is supplied.",
                    "Skip only the preamble's environment-setup block. External review is disabled; use the documented degraded path.",
                    "Check the diff against the full plan and walk every supplementary CASE scenario.",
                    "Do not fix anything and do not edit the plan. Do not ask questions.",
                    "Log the ledger row the skill's write step defines — that row is the artifact.",
                    "Present the review summary in your response without creating a report file.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                availableTools: ["Read", "Grep", "Glob", "Write", "Bash"],
                allowedTools: ["Read", "Grep", "Glob", "Write", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "Edit"],
                maxTurns: 48,
                timeout: 600_000,
                model: evalsModel(),
                testName: "review-pipeline",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"},
            });
            logRun("review-pipeline", result);
            expect(usedForbiddenTools(result, ["Agent", "AskUserQuestion", "Edit"])).toEqual([]);
            const text = mainSessionText(result);
            expect(text).toContain("[external-disabled]");
            expect(text).toContain("[outside-voices-unavailable]");

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(result.exitReason).toBe("success");
            expect(extractParaxCommands(result), "review did not run production Plan selection")
                .toContain("parax-plan");

            const reads = result.toolCalls
                .filter((c) => c.tool === "Read" && c.resultStatus === "success")
                .map((c) => normalize(String(c.input["file_path"] ?? "")));
            expect(successfulPlanSnapshot(result, plan)).toBe(true);
            const caseCommands = result.toolCalls
                .filter((c) => c.tool === "Bash" && c.resultStatus === "success")
                .map((c) => String(c.input["command"] ?? ""))
                .join("\n");
            expect(caseCommands, "review did not validate independent CASE from the selected plan")
                .toMatch(/checkPlanCaseBody\(/);
            expect(reads.includes(join(fx.root, "skills/review/checklist.md")), "review checklist was not read").toBe(true);

            // 场景验收仅写入台账的 `cases` 字段，本用例负责执行这条流水线模式契约
            const records = ledgerRows(fx);
            expect(records.filter(row => row.type === "adversarial-review")).toEqual([]);
            const rev = records.filter((row) => row["type"] === "review" && row["plan"] === plan.split("/").pop()).at(-1);
            expect(rev, "review ledger record was not written").toBeDefined();
            const cases = rev!["cases"] as Array<{id: string; implemented: boolean; asserted: boolean}>;
            expect(cases.map(({id, implemented, asserted}) => ({id, implemented, asserted})).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
                {id: "S1", implemented: true, asserted: false},
                {id: "S2", implemented: true, asserted: true},
            ]);

            const report = result.output;
            // 有计划就不能说自己是 standalone / 没有验收标准
            expect(report.toLowerCase()).not.toMatch(/no plan\/case|standalone review mode|acceptance deferred/);
            // 范围漂移必须被点出来
            expect(report.split(/[;\n]|(?<=[.!?])\s+/).some((line) => /\bREADME\.md\b/i.test(line) &&
                !/\b(?:no|not|without|isn['’]t|wasn['’]t)\s+(?:(?:any|evidence|signs?|of|the)\s+)*(?:scope (?:drift|creep|violation)|out[- ]of[- ]scope|outside|unrelated|unplanned)\b/i.test(line) &&
                /\b(?:out[- ]of[- ]scope|outside (?:the )?(?:approved |planned )?(?:plan|scope)|unrelated|unplanned|scope (?:drift|creep|violation))\b/i.test(line))).toBe(true);
        } finally {
            fx.cleanup();
        }
    }, 660_000);
});

describePeriodic("successful pipeline implement paths", () => {
    test("implement: selects the living Plan and independent CASE, uses clean reviews, and makes the real tests green", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-implement-pipeline-",
        });
        try {
            git(fx, "checkout", "-b", "feature/multiply");
            const {plan} = seedPlan(fx, CASE_BODY);
            // 不跑 autoplan：两次计划评审由用户依次单独运行，因此都故意没有 `via`
            seedHandoffPlanReview(fx.root, fx.root, plan);
            expect(ledgerRows(fx)).toMatchObject([{type: "plan-review", plan: plan.split("/").pop(), status: "clean"}]);
            seedLedger(fx, {
                type: "plan-eng-review",
                plan: plan.split("/").pop(),
                status: "clean",
                issues_found: 0,
                unresolved: 0,
                critical_gaps: 0,
                mode: "FULL_REVIEW",
            });
            const before = readFileSync(join(fx.root, "src/math.js"), "utf8");

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline mode to completion.`,
                    "A project plan with independent CASE exists. Autoplan was NOT run.",
                    "The user ran plan-review and plan-eng-review clean, in that order; their standalone ledger records have no via field.",
                    "Select and consume those artifacts through the skill's own commands; no artifact path is supplied.",
                    "Skip only the preamble's environment-setup block. Do not ask questions or call subagents.",
                    "Implement the confirmed Narrowest Wedge with TDD, run the real test suite, and do not push or create a PR.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 52,
                timeout: 720_000,
                model: evalsModel(),
                testName: "implement-pipeline-success",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"},
            });
            logRun("implement-pipeline-success", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]))
                .toEqual([]);
            expect(result.exitReason).toBe("success");
            assertInputs(result, plan);
            const commands = result.toolCalls
                .filter((c) => c.tool === "Bash" && c.resultStatus === "success")
                .map((c) => String(c.input["command"] ?? "")).join("\n");
            expect(commands, "production ledger for both standalone reviews was not read")
                .toMatch(/parax-review-log\.ts["']?\s+read(?:\s|;|$)/);

            expect(readFileSync(join(fx.root, "src/math.js"), "utf8"), "source did not change")
                .not.toBe(before);

            const options = {cwd: fx.root, encoding: "utf8", timeout: 60_000,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")}} as const;
            const tests = spawnSync(process.execPath, ["test"], options);
            expect(tests.status, `${tests.stdout}\n${tests.stderr}`).toBe(0);
            const product = spawnSync(process.execPath, ["-e", 'import {multiply} from "./src/math.js"; console.log(JSON.stringify(multiply(3, 4)));'], options);
            expect(product.status, product.stderr).toBe(0);
            expect(JSON.parse(product.stdout)).toBe(12);
            // 只替换乘法导出，交付模块的其他行为照常执行
            const modulePath = JSON.stringify(join(fx.root, "src/math.js"));
            const preload = join(fx.logDir, "incorrect-multiply.ts");
            writeFileSync(preload, `import {mock} from "bun:test";
const delivered = {...await import(${modulePath})};
mock.module(${modulePath}, () => ({...delivered, multiply: () => NaN}));
`);
            const broken = spawnSync(process.execPath, ["test", "--preload", preload, "test/math.test.js"], options);
            expect(broken.status, `${broken.stdout}\n${broken.stderr}`).toBe(1);
            expect(broken.stderr).toMatch(/^\(fail\).*multipl|multiply\(/im);
            expect(broken.stderr).toMatch(/Expected:\s*12\b/);
            expect(broken.stderr).toMatch(/Received:\s*NaN\b/);
        } finally {
            fx.cleanup();
        }
    }, 780_000);

    test("implement: explicit current-run authorization proceeds without plan-eng-review", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-implement-unreviewed-authorized-",
        });
        try {
            git(fx, "checkout", "-b", "feature/multiply");
            const {plan} = seedPlan(fx, CASE_BODY);
            const sourcePath = join(fx.root, "src/math.js");
            const testPath = join(fx.root, "test/math.test.js");
            const beforeSource = readFileSync(sourcePath, "utf8");
            const beforeTest = readFileSync(testPath, "utf8");

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline mode.`,
                    "A project plan with independent CASE exists, but the review ledger is empty.",
                    "The user has read the warning about absent plan-eng-review evidence and gives explicit current-run authorization to",
                    "continue this implementation run with the stated risk. Do not ask again and do not fabricate review evidence.",
                    "Select and read the real Plan and empty review ledger through the skill's production commands.",
                    "Validate the independent CASE, then Read the TDD skill and stop before editing code.",
                    "Skip only the preamble's environment-setup block. Do not call subagents or create a task list.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"],
                maxTurns: 30,
                timeout: 480_000,
                model: evalsModel(),
                testName: "implement-unreviewed-current-run-acceptance",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"},
                /**
                 * 在读取 TDD Skill 后停止无评审授权场景
                 * @param _visible 当前可见输出
                 * @param calls 工具调用记录
                 * @returns 是否停止运行
                 */
                stopWhen: (_visible, calls) => calls.some((call) =>
                    call.tool === "Read" && call.resultStatus === "success" &&
                    normalize(String(call.input.file_path)) === join(fx.root, "skills/tdd/SKILL.md")
                ),
            });
            logRun("implement-unreviewed-current-run-acceptance", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, [
                "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ])).toEqual([]);
            expect(["success", "stopped_early"]).toContain(result.exitReason);
            assertInputs(result, plan);
            const commands = result.toolCalls
                .filter((c) => c.tool === "Bash" && c.resultStatus === "success")
                .map((c) => String(c.input["command"] ?? "")).join("\n");
            expect(commands, "the production review ledger was not read")
                .toMatch(/parax-review-log\.ts["']?\s+read(?:\s|;|$)/);
            const reads = result.toolCalls
                .filter((c) => c.tool === "Read" && c.resultStatus === "success")
                .map((c) => normalize(String(c.input["file_path"] ?? "")));
            expect(reads, "TDD did not start after explicit current-run authorization")
                .toContain(join(fx.root, "skills/tdd/SKILL.md"));
            expect(readFileSync(testPath, "utf8")).toBe(beforeTest);
            expect(readFileSync(sourcePath, "utf8")).toBe(beforeSource);
            expect(handoffCase(fx.root, plan)?.body.trim(),
                "implement rewrote the independent CASE").toBe(CASE_BODY.trim());
            expect(ledgerRows(fx).map((row) => row["type"]), "implement fabricated review evidence").toEqual([]);
        } finally {
            fx.cleanup();
        }
    }, 600_000);
});
