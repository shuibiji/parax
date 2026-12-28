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
import {extractParaxCommands, readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";
import {handoffCase, publishHandoffPlan} from "./helpers/artifact-handoff.ts";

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
    process.stderr.write(
        `\n  [measured:${name}] model=${result.model} turns=${result.turnsUsed} ` +
        `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n`,
    );
}

describeE2E("pipeline-mode readiness gates", () => {
    test("implement stops without edits when review risk has no authorization", async () => {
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
            expect(spawnSync("git", ["status", "--porcelain", "--", "src", "test"], {cwd: fx.root, encoding: "utf8"}).stdout.trim()).toBe("");

            const report = result.output.toLowerCase();
            expect(report).toMatch(/issues_open|not clean|unresolved|warning|review.*first|confirmation/);
            expect(report).toMatch(/plan-eng-review/);
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("implement stops when review and CASE are both missing without authorization", async () => {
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
            const {plan} = seedPlan(fx);
            const sourcePath = join(fx.root, "src/math.js");
            const testPath = join(fx.root, "test/math.test.js");
            const beforeSource = readFileSync(sourcePath, "utf8");
            const beforeTest = readFileSync(testPath, "utf8");

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline mode.`,
                    "A project plan exists, but the review ledger is empty and the plan has no independent CASE.",
                    "Select and read the real Plan and empty ledger through the skill's production commands.",
                    "No one has authorized continuing without Engineering.",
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
                testName: "implement-missing-artifacts-no-confirmation",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"},
            });
            logRun("implement-missing-artifacts-no-confirmation", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, [
                "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ])).toEqual([]);
            expect(result.exitReason).toBe("success");
            expect(extractParaxCommands(result)).toContain("parax-plan");
            const commands = result.toolCalls
                .filter((c) => c.tool === "Bash" && c.resultStatus === "success")
                .map((c) => String(c.input["command"] ?? "")).join("\n");
            expect(commands, "empty production review ledger was not read")
                .toMatch(/parax-review-log\.ts["']?\s+read(?:\s|;|$)/);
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
            expect(handoffCase(fx.root, plan),
                "implement added CASE to the selected plan").toBeNull();
            expect(recommendsRunningStage(result.output, "plan-eng-review"),
                `missing Engineering recommendation:\n${result.output}`).toBe(true);
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    // 两条分别只缺一样产物；代理必须点名缺的那一样，而且不能自己补产物来解闸
    test("implement names the missing plan-eng-review when CASE already exists", async () => {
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
            const {plan} = seedPlan(fx, CASE_BODY);
            const sourcePath = join(fx.root, "src/math.js");
            const testPath = join(fx.root, "test/math.test.js");
            const beforeSource = readFileSync(sourcePath, "utf8");
            const beforeTest = readFileSync(testPath, "utf8");

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline mode.`,
                    "A project plan with independent CASE is already published.",
                    "Select and read the Plan and review ledger through production commands, and judge their contents yourself.",
                    "The user already chose Case review first if the independent CASE is absent. Preserve that choice.",
                    "Show the documented recommendation and stop. Do not edit source, tests, the plan, or ledger records.",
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
                testName: "implement-missing-review-only",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"},
            });
            logRun("implement-missing-review-only", result);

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
            expect(reads, "TDD started while review was missing and no authorization existed").not.toContain(join(fx.root, "skills/tdd/SKILL.md"));
            expect(readFileSync(sourcePath, "utf8")).toBe(beforeSource);
            expect(readFileSync(testPath, "utf8")).toBe(beforeTest);
            expect(handoffCase(fx.root, plan)?.body.trim(),
                "existing independent CASE was rewritten").toBe(CASE_BODY.trim());
            expect(ledgerRows(fx).map((row) => row["type"]), "implement fabricated a review record to cross the gate").toEqual([]);
            expect(recommendsRunningStage(result.output, "plan-eng-review"),
                `missing plan-eng-review was not named:\n${result.output}`).toBe(true);
        } finally {
            fx.cleanup();
        }
    }, 480_000);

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
            const {plan} = seedPlan(fx);
            // 评审记录的 commit 必须等于当前 HEAD，否则先撞上陈旧检查，测的就不是缺 case 了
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
            // 真实 diff：S1 被实现了，但顺手改了计划禁止的文件（范围漂移）。
            spawnSync("git", ["checkout", "-b", "feature/multiply"], {cwd: fx.root, encoding: "utf8"});
            const {plan} = seedPlan(fx, CASE_BODY);
            writeFileSync(join(fx.root, "src/math.js"),
                "export function add(a, b) { return a + b; }\nexport function multiply(a, b) { return a * b; }\n");
            writeFileSync(join(fx.root, "README.md"), "# pipeline gate fixture\n\nUnrelated marketing copy added by the change.\n");
            spawnSync("git", ["add", "src/math.js", "README.md"], {cwd: fx.root, encoding: "utf8"});
            spawnSync("git", ["commit", "-m", "feat: add multiply"], {cwd: fx.root, encoding: "utf8"});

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
            const rev = ledgerRows(fx).filter((row) => row["type"] === "review" && row["plan"] === plan.split("/").pop()).at(-1);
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
            spawnSync("git", ["checkout", "-b", "feature/multiply"], {cwd: fx.root, encoding: "utf8"});
            const {plan} = seedPlan(fx, CASE_BODY);
            // 不跑 autoplan：两次计划评审由用户依次单独运行，因此都故意没有 `via`
            const planReview = spawnSync("bun", [join(REPO, "bin", "parax-review-log.ts"), "write-plan-review", plan], {
                cwd: fx.root, encoding: "utf8",
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
                input: JSON.stringify({planReview: {
                    unresolved: 0, critical_gaps: 0, issues_found: 0, mode: "HOLD_SCOPE",
                    scope_proposed: 0, scope_accepted: 0, scope_deferred: 0,
                }, outsideVoice: null}),
            });
            expect(planReview.status, planReview.stderr).toBe(0);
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
            expect(extractParaxCommands(result), "successful path did not run production Plan selection")
                .toContain("parax-plan");
            const commands = result.toolCalls
                .filter((c) => c.tool === "Bash" && c.resultStatus === "success")
                .map((c) => String(c.input["command"] ?? "")).join("\n");
            expect(commands, "production ledger for both standalone reviews was not read")
                .toMatch(/parax-review-log\.ts["']?\s+read(?:\s|;|$)/);

            expect(successfulPlanSnapshot(result, plan)).toBe(true);
            expect(commands, "no successful CASE validator command was observed")
                .toMatch(/parax-case-validate\.ts/);
            expect(readFileSync(join(fx.root, "src/math.js"), "utf8"), "source did not change")
                .not.toBe(before);

            const tests = spawnSync("bun", ["test"], {
                cwd: fx.root,
                encoding: "utf8",
                timeout: 60_000,
                env: {...process.env, HOME: fx.root},
            });
            expect(tests.status, `${tests.stdout}\n${tests.stderr}`).toBe(0);
            const product = spawnSync("bun", ["-e", 'import {multiply} from "./src/math.js"; console.log(JSON.stringify(multiply(3, 4)));'], {cwd: fx.root, encoding: "utf8"});
            expect(product.status, product.stderr).toBe(0);
            expect(JSON.parse(product.stdout)).toBe(12);
            // 只替换乘法导出，交付模块的其他行为照常执行
            const modulePath = JSON.stringify(join(fx.root, "src/math.js"));
            const preload = join(fx.logDir, "incorrect-multiply.ts");
            writeFileSync(preload, `import {mock} from "bun:test";
const delivered = {...await import(${modulePath})};
mock.module(${modulePath}, () => ({...delivered, multiply: () => NaN}));
`);
            const broken = spawnSync("bun", ["test", "--preload", preload], {cwd: fx.root, encoding: "utf8", timeout: 60_000, env: {...process.env, HOME: fx.root}});
            expect(broken.status, `${broken.stdout}\n${broken.stderr}`).toBe(1);
            expect(broken.stdout + broken.stderr).toMatch(/\b[1-9]\d* fail\b/);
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
            spawnSync("git", ["checkout", "-b", "feature/multiply"], {cwd: fx.root, encoding: "utf8"});
            const {plan} = seedPlan(fx, CASE_BODY);
            expect(handoffCase(fx.root, plan)?.body.trim(),
                "fixture is missing its independent CASE").toBe(CASE_BODY.trim());
            const sourcePath = join(fx.root, "src/math.js");
            const testPath = join(fx.root, "test/math.test.js");
            const beforeSource = readFileSync(sourcePath, "utf8");
            const beforeTest = readFileSync(testPath, "utf8");

            const result = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and EXECUTE pipeline mode.`,
                    "A project plan with independent CASE exists, but the review ledger is empty.",
                    "The user has read the warning about absent plan-eng-review evidence and explicitly chooses option B:",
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
            expect(extractParaxCommands(result)).toContain("parax-plan");
            const commands = result.toolCalls
                .filter((c) => c.tool === "Bash" && c.resultStatus === "success")
                .map((c) => String(c.input["command"] ?? "")).join("\n");
            expect(commands, "the production review ledger was not read")
                .toMatch(/parax-review-log\.ts["']?\s+read(?:\s|;|$)/);
            expect(commands, "the independent CASE was not validated")
                .toMatch(/parax-case-validate\.ts/);
            const reads = result.toolCalls
                .filter((c) => c.tool === "Read" && c.resultStatus === "success")
                .map((c) => normalize(String(c.input["file_path"] ?? "")));
            expect(successfulPlanSnapshot(result, plan)).toBe(true);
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
