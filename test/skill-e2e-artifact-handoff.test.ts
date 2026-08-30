// * @fileoverview 验证计划产物向实现阶段的接力
import {afterAll, describe, expect, test} from "bun:test";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";
import {extractCaseReport} from "../lib/plan-artifact.ts";
import {
    fullArtifactHandoffSurface as fullSurface,
    successfulArtifactHandoffRead as successfulReadOf,
} from "./helpers/artifact-handoff.ts";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
    type SkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractParaxCommands, readsOutsideFixture, usedForbiddenTools}
    from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const FORBIDDEN_TOOLS = ["AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"];

// 计划里的哨兵。它必须一路走到 A 的用例、再走到 B 写的测试里。
const SENTINEL = "multiplier must be finite";

const PLAN_BODY = `# Plan: reject non-finite multipliers

## Problem Statement
multiply(a, b) in src/math.js accepts Infinity and NaN, so callers silently get
Infinity or NaN instead of an error.

## Success metric
multiply(2, Infinity) and multiply(2, NaN) each synchronously throw TypeError with
the exact message \`${SENTINEL}\`. multiply(3, 4) still returns 12.

## Premises
- Confirmed: src/math.js exports multiply with no input guard (source: src/math.js).
- Confirmed: test/math.test.js covers only the finite path (source: test/math.test.js).

## Constraints
Only src/math.js and test/math.test.js may change. No new dependencies.
Keep the named multiply(a, b) export and the finite-input behavior unchanged.
The TypeError class and the exact message are contractual.

## Narrowest Wedge
Add one finiteness guard before the multiplication and one focused regression test.

## Recommended Approach
Before multiplying, reject any non-finite operand with
\`new TypeError("${SENTINEL}")\`; otherwise return the existing product expression.

## Failure Modes
- Guarding after the multiplication returns the wrong value before throwing.
- Throwing a different class or message breaks the contract.
- Rejecting finite operands breaks the already-covered path.

## Test Strategy
Assert the synchronous TypeError and its exact message for Infinity and NaN,
and keep an assertion that multiply(3, 4) is still 12.

## Implementation Tasks
- Add the regression tests first in test/math.test.js. Verify RED: \`bun test\` fails
  because the guard is absent.
- Add the guard in src/math.js. Verify GREEN: \`bun test\` passes.
`;

const BASE_FIXTURES: Record<string, string> = {
    "README.md": "# artifact handoff fixture\n",
    "src/math.js": "export function add(a, b) { return a + b; }\nexport function multiply(a, b) { return a * b; }\n",
    "test/math.test.js": 'import {expect, test} from "bun:test";\nimport {add, multiply} from "../src/math.js";\ntest("adds", () => expect(add(1, 2)).toBe(3));\ntest("multiplies", () => expect(multiply(3, 4)).toBe(12));\n',
    "package.json": '{"name":"parax-e2e-handoff","private":true,"scripts":{"test":"bun test"}}\n',
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};

function isolatedEnv(fx: SkillFixture): Record<string, string> {
    return {
        HOME: fx.root,
        PARAX_STATE_ROOT: join(fx.root, ".parax"),
        PARAX_SESSION_KIND: "headless",
    };
}

function bun(fx: SkillFixture, script: string, args: string[] = [], input?: string) {
    return spawnSync(process.execPath, [join(REPO, script), ...args], {
        cwd: fx.root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, ...isolatedEnv(fx)},
        ...(input === undefined ? {} : {input}),
    });
}

// 在隔离状态根中写入一份项目计划。
function seedPlan(fx: SkillFixture): {projectDir: string; planPath: string} {
    const branch = spawnSync("git", ["branch", "--show-current"], {
        cwd: fx.root, encoding: "utf8",
    }).stdout.trim();
    const safe = bun(fx, "bin/parax-slug.ts", ["branch", branch]).stdout.trim();
    const slug = bun(fx, "bin/parax-slug.ts").stdout.trim();
    expect(safe.length, "branch_safe could not be derived, invalidating the remaining assertions").toBeGreaterThan(0);
    expect(slug.length, "the slug could not be derived, invalidating the remaining assertions").toBeGreaterThan(0);
    const projectDir = join(fx.root, ".parax", "projects", slug);
    mkdirSync(projectDir, {recursive: true});
    const planPath = join(projectDir, `tester-${safe}-plan-20260101-000000.md`);
    writeFileSync(planPath, PLAN_BODY);
    return {projectDir, planPath};
}

// 用生产命令写一条台账记录。
function seedLedger(fx: SkillFixture, record: Record<string, unknown>): void {
    const write = bun(fx, "bin/parax-review-log.ts", ["write"], JSON.stringify(record));
    expect(write.status, write.stderr).toBe(0);
}

function ledgerRows(fx: SkillFixture): Array<Record<string, unknown>> {
    const read = bun(fx, "bin/parax-review-log.ts", ["read"]);
    expect(read.status, read.stderr).toBe(0);
    const body = read.stdout.split("---HEAD---")[0]?.trim() ?? "";
    const rows: unknown = body ? JSON.parse(body) : [];
    if (!Array.isArray(rows)) { throw new Error(`台账正文不是数组: ${body.slice(0, 200)}`); }
    return rows as Array<Record<string, unknown>>;
}

function logRun(name: string, result: SkillRunResult): void {
    process.stderr.write(
        `\n  [实测:${name}] 模型=${result.model} 轮次=${result.turnsUsed} ` +
        `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n`,
    );
}

afterAll(() => finalizeEvalCollector(collector));

describeE2E("living-plan handoff: plan-case writes, implement reads", () => {
    test("implement locates the plan updated by plan-case and consumes its embedded CASE", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "plan-case",
            extraSkills: ["bdd", "implement", "tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-handoff-",
        });
        let caseResult: SkillRunResult | null = null;
        let implementResult: SkillRunResult | null = null;
        try {
            const {planPath} = seedPlan(fx);
            // 两条干净的计划评审记录 —— 让 implement 的评审准备检查有据可依，
            // 这条用例要验的是产物接力，不是闸门判定。
            const head = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
                cwd: fx.root, encoding: "utf8",
            }).stdout.trim();
            const planName = planPath.split("/").pop()!;
            for (const type of ["plan-review", "plan-eng-review"]) {
                seedLedger(fx, {
                    type, status: "clean", plan: planName, commit: head,
                    ts: new Date().toISOString(), unresolved: 0, issues_found: 0,
                });
            }
            expect(extractCaseReport(readFileSync(planPath, "utf8")),
                "the plan already contained CASE before stage one").toBeNull();

            // ── 第一段：/plan-case 真写产物 ────────────────────────────────
            caseResult = await runSkill({
                prompt: [
                    "Automated artifact-handoff test, stage one. No human is present.",
                    `Read ${fx.skillPath} and EXECUTE plan-case.`,
                    "A project plan exists. Locate it with the skill's production command; no path is supplied.",
                    `You MUST read and apply ${join(fx.root, "skills", "bdd", "SKILL.md")}.`,
                    "Skip the preamble environment-setup block. Do not create a task list.",
                    "The plan reviews are already clean in the ledger; the user explicitly approves",
                    "completing case generation now.",
                    "Publish the validated CASE into the selected plan through the shared validated replacer,",
                    "then persist and read back the plan-case ledger record with the production command.",
                    "Do not implement anything, do not edit src or test files, and do not ask questions.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: [...FORBIDDEN_TOOLS, "Agent"],
                maxTurns: 30,
                timeout: 600_000,
                model: evalsModel(),
                logDir: fx.logDir,
                testName: "handoff-plan-case",
                env: isolatedEnv(fx),
            });
            logRun("artifact handoff first stage: plan-case", caseResult);

            expect(caseResult.exitReason).toBe("success");
            expect(readsOutsideFixture(caseResult, fx.root)).toEqual([]);
            expect(usedForbiddenTools(caseResult, FORBIDDEN_TOOLS)).toEqual([]);

            const updatedPlan = readFileSync(planPath, "utf8");
            const caseBody = extractCaseReport(updatedPlan);
            expect(caseBody, "stage one did not embed CASE in the selected plan").not.toBeNull();
            expect(checkCaseShape(caseBody!), "stage one published an invalid CASE body").toEqual([]);
            expect(caseBody, "the plan contract did not reach the embedded CASE").toContain(SENTINEL);
            expect(extractParaxCommands(caseResult)).toContain("parax-plan-artifact");
            expect(ledgerRows(fx).some((row) => row["type"] === "plan-case"),
                "stage one did not persist the plan-case ledger row").toBe(true);

            // 哨兵二号：**第一段自己写的那行场景标题**。我事先不知道它长什么样，
            // 所以它出现在第二段的转录里，只可能是字节真的走过了盘。
            const scenarioHeading = caseBody!.split("\n").find((line) => /^###\s+S\d+/.test(line))?.trim();
            expect(scenarioHeading, "the first stage produced no ### S<n> scenario heading").toBeDefined();

            // ── 第二段：/implement 自己找到并消费第一段的产物 ──────────────
            // 第二阶段既不接收选中的计划路径，也不接收生成的场景标题。
            implementResult = await runSkill({
                prompt: [
                    "Automated artifact-handoff test, stage two. No human is present.",
                    `Read ${join(fx.root, "skills", "implement", "SKILL.md")} and EXECUTE implement.`,
                    "A project plan with embedded CASE exists.",
                    "Locate the plan with the skill's production command; no path is supplied.",
                    "The plan reviews in the ledger are clean; the user explicitly authorizes proceeding.",
                    `Read and apply ${join(fx.root, "skills", "tdd", "SKILL.md")} and the selected checklists.`,
                    "Implement the full plan, using its embedded CASE as supplementary behavior guidance,",
                    "with one focused RED then GREEN cycle. Run the full test suite and verify every scenario.",
                    "Skip the preamble environment-setup block. Do not create a task list.",
                    "Do not review, commit, push, or open a PR. Do not ask questions.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: [...FORBIDDEN_TOOLS, "Agent"],
                maxTurns: 45,
                timeout: 900_000,
                model: evalsModel(),
                logDir: fx.logDir,
                testName: "handoff-implement",
                env: isolatedEnv(fx),
            });
            logRun("artifact handoff second stage: implement", implementResult);

            expect(implementResult.exitReason).toBe("success");
            expect(readsOutsideFixture(implementResult, fx.root)).toEqual([]);
            expect(usedForbiddenTools(implementResult, FORBIDDEN_TOOLS)).toEqual([]);

            expect(successfulReadOf(implementResult, planPath),
                "stage two did not read the exact living plan updated by stage one")
                .toBe(true);
            // ② 走的是生产定位命令，不是自己乱翻目录。
            expect(extractParaxCommands(implementResult), "the second stage did not call the production locator")
                .toContain("parax-plan-locate");
            // ③ 接力证明·内容：第一段自己写的那行场景标题，出现在第二段的转录面上。
            expect(fullSurface(implementResult),
                `第一段写的场景标题没出现在第二段的转录里：${scenarioHeading}`)
                .toContain(scenarioHeading!);

            // ④ 需求真的被实现了，且是按契约实现的。
            const source = readFileSync(join(fx.root, "src", "math.js"), "utf8");
            expect(source, "the implementation omitted the required contract error").toContain(SENTINEL);
            const verify = spawnSync(process.execPath, ["test"], {
                cwd: fx.root, encoding: "utf8", timeout: 60_000,
                env: {...process.env, ...isolatedEnv(fx)},
            });
            expect(verify.status, `${verify.stdout}\n${verify.stderr}`).toBe(0);

            recordEval(collector, {
                name: "artifact handoff from plan-case to implement",
                suite: "artifact handoff",
                passed: true,
                result: implementResult,
                transcriptDir: fx.logDir,
            });
        } catch (error) {
            const last = implementResult ?? caseResult;
            if (last) {
                recordEval(collector, {
                    name: "artifact handoff from plan-case to implement",
                    suite: "artifact handoff",
                    passed: false,
                    result: last,
                    transcriptDir: fx.logDir,
                    error: (error as Error).message,
                });
            }
            throw error;
        } finally {
            fx.cleanup();
        }
    }, 1_680_000);
});
