/**
 * @fileoverview 验证 plan-case-review 与 implement 通过同一份持续计划完成产物接力
 */
import {afterAll, describe, expect, test} from "bun:test";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";
import {extractCaseReport} from "../lib/plan-artifact.ts";
import {fullArtifactHandoffSurface as fullSurface} from "./helpers/artifact-handoff.ts";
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

// 贯穿计划、CASE 和实现测试的哨兵值
const SENTINEL = "multiplier must be finite";

const PLAN_BODY = `# Plan

## Problem Statement
multiply(a, b) in src/math.js accepts Infinity and NaN, so callers silently get
Infinity or NaN instead of an error.

## Constraints
Only src/math.js and test/math.test.js may change. No new dependencies.
Keep the named multiply(a, b) export and the finite-input behavior unchanged.
The TypeError class and the exact message are contractual.

## Narrowest Wedge
Add one finiteness guard before the multiplication and one focused regression test.

## Premises
- Confirmed: src/math.js exports multiply with no input guard (source: src/math.js).
- Confirmed: test/math.test.js covers only the finite path (source: test/math.test.js).

## Recommended Approach
Before multiplying, reject any non-finite operand with
\`new TypeError("${SENTINEL}")\`; otherwise return the existing product expression.

## Risks & Drawbacks
- Guarding after the multiplication returns the wrong value before throwing.
- Throwing a different class or message breaks the contract.
- Rejecting finite operands breaks the already-covered path.

## Success Criteria
multiply(2, Infinity) and multiply(2, NaN) each synchronously throw TypeError with
the exact message \`${SENTINEL}\`. multiply(3, 4) still returns 12. Assert the
synchronous error class and exact message, and preserve the finite-path assertion.

## Implementation Tasks
- [ ] **T1 (P1)** — tests — Add non-finite multiplier regression coverage
  - Surfaced by: Plan — finite-only coverage leaves the required error behavior unverified
  - Files: test/math.test.js
  - Verify: bun test test/math.test.js
- [ ] **T2 (P1)** — math — Reject non-finite multipliers
  - Surfaced by: Plan — multiply currently accepts Infinity and NaN
  - Files: src/math.js
  - Verify: bun test test/math.test.js
`;

const BASE_FIXTURES: Record<string, string> = {
    "README.md": "# artifact handoff fixture\n",
    "src/math.js": "export function add(a, b) { return a + b; }\nexport function multiply(a, b) { return a * b; }\n",
    "test/math.test.js": 'import {expect, test} from "bun:test";\nimport {add, multiply} from "../src/math.js";\ntest("adds", () => expect(add(1, 2)).toBe(3));\ntest("multiplies", () => expect(multiply(3, 4)).toBe(12));\n',
    "package.json": '{"name":"parax-e2e-handoff","private":true,"scripts":{"test":"bun test"}}\n',
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};

/**
 * 构造夹具专用的隔离环境
 * @param fx Skill 夹具
 * @returns 隔离环境变量
 */
function isolatedEnv(fx: SkillFixture): Record<string, string> {
    return {
        HOME: fx.root,
        PARAX_STATE_ROOT: join(fx.root, ".parax"),
        PARAX_SESSION_KIND: "headless",
    };
}

/**
 * 在夹具仓库中执行生产脚本
 * @param fx Skill 夹具
 * @param script 生产脚本相对路径
 * @param args 脚本参数
 * @param input 标准输入
 * @returns 子进程结果
 */
function bun(fx: SkillFixture, script: string, args: string[] = [], input?: string) {
    return spawnSync(process.execPath, [join(REPO, script), ...args], {
        cwd: fx.root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, ...isolatedEnv(fx)},
        ...(input === undefined ? {} : {input}),
    });
}

/**
 * 在隔离状态目录中写入项目计划
 * @param fx Skill 夹具
 * @returns 项目状态目录和计划路径
 */
function seedPlan(fx: SkillFixture): {projectDir: string; planPath: string} {
    const branch = spawnSync("git", ["branch", "--show-current"], {
        cwd: fx.root,
        encoding: "utf8",
    }).stdout.trim();
    const safe = bun(fx, "bin/parax-slug.ts", ["branch", branch]).stdout.trim();
    const slug = bun(fx, "bin/parax-slug.ts").stdout.trim();
    expect(safe.length, "branch_safe could not be derived; later checks would be invalid")
        .toBeGreaterThan(0);
    expect(slug.length, "slug could not be derived; later checks would be invalid")
        .toBeGreaterThan(0);
    const projectDir = join(fx.root, ".parax", "projects", slug);
    mkdirSync(projectDir, {recursive: true});
    const planPath = join(projectDir, `tester-${safe}-plan-20260101-000000.md`);
    writeFileSync(planPath, PLAN_BODY);
    return {projectDir, planPath};
}

/**
 * 通过生产命令写入评审记录
 * @param fx Skill 夹具
 * @param record 评审记录
 */
function seedLedger(fx: SkillFixture, record: Record<string, unknown>): void {
    const write = bun(fx, "bin/parax-review-log.ts", ["write"], JSON.stringify(record));
    expect(write.status, write.stderr).toBe(0);
}

/**
 * 通过生产命令读取评审记录
 * @param fx Skill 夹具
 * @returns 评审记录列表
 */
function ledgerRows(fx: SkillFixture): Array<Record<string, unknown>> {
    const read = bun(fx, "bin/parax-review-log.ts", ["read"]);
    expect(read.status, read.stderr).toBe(0);
    const body = read.stdout.split("---HEAD---")[0]?.trim() ?? "";
    const rows: unknown = body ? JSON.parse(body) : [];
    if (!Array.isArray(rows)) {
        throw new Error(`review ledger body is not an array: ${body.slice(0, 200)}`);
    }
    return rows as Array<Record<string, unknown>>;
}

/**
 * 确认主会话通过严格解析器读取了准确计划
 * @param result Skill 执行结果
 * @param planPath 正式计划路径
 * @returns 是否存在匹配的成功快照
 */
function successfulPlanSnapshot(result: SkillRunResult, planPath: string): boolean {
    return result.toolCalls.some((call) => {
        if (call.tool !== "Bash" || call.resultStatus !== "success" ||
            !String(call.input["command"] ?? "").includes("read-published")) {
            return false;
        }
        return call.output.split("\n").some((line) => {
            try {
                return JSON.parse(line)["planPath"] === planPath;
            } catch {
                return false;
            }
        });
    });
}

/**
 * 输出真实 Skill 执行摘要
 * @param name 执行阶段名称
 * @param result Skill 执行结果
 */
function logRun(name: string, result: SkillRunResult): void {
    process.stderr.write(
        `\n  [run:${name}] model=${result.model} turns=${result.turnsUsed} ` +
        `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n`,
    );
}

afterAll(() => finalizeEvalCollector(collector));

describeE2E("living-plan handoff: plan-case-review writes, implement reads", () => {
    test("implement selects the Plan updated by plan-case-review and consumes its embedded CASE", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "plan-case-review",
            extraSkills: ["bdd", "implement", "tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-handoff-",
        });
        let caseResult: SkillRunResult | null = null;
        let implementResult: SkillRunResult | null = null;
        try {
            const {planPath} = seedPlan(fx);
            /**
             * 两条干净记录让 Implement 的准备检查通过，使本用例只验证产物接力
             */
            const planName = planPath.split("/").pop()!;
            seedLedger(fx, {
                type: "plan-review",
                status: "clean",
                plan: planName,
                unresolved: 0,
                issues_found: 0,
            });
            seedLedger(fx, {
                type: "plan-eng-review",
                status: "clean",
                plan: planName,
                unresolved: 0,
                issues_found: 0,
                critical_gaps: 0,
                mode: "FULL_REVIEW",
            });
            expect(extractCaseReport(readFileSync(planPath, "utf8")),
                "the plan already contained CASE before stage one").toBeNull();

            // 第一阶段由 plan-case-review 写入产物
            caseResult = await runSkill({
                /**
                 * CASE 和台账均发布后停止第一阶段
                 * @returns 是否已取得完整接力证据
                 */
                stopWhen: () => {
                    try {
                        return extractCaseReport(readFileSync(planPath, "utf8")) !== null
                            && ledgerRows(fx).some((row) => row["type"] === "plan-case");
                    } catch {
                        return false;
                    }
                },
                prompt: [
                    "Automated artifact-handoff test, stage one. No human is present.",
                    `Read ${fx.skillPath} and EXECUTE plan-case-review.`,
                    "A project Plan exists. Select it with the skill's production commands; no path is supplied.",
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
                maxTurns: 45,
                timeout: 600_000,
                model: evalsModel(),
                logDir: fx.logDir,
                testName: "handoff-plan-case-review",
                env: isolatedEnv(fx),
            });
            logRun("plan-case-review handoff stage", caseResult);

            expect(["success", "stopped_early"]).toContain(caseResult.exitReason);
            expect(readsOutsideFixture(caseResult, fx.root)).toEqual([]);
            expect(usedForbiddenTools(caseResult, FORBIDDEN_TOOLS)).toEqual([]);

            const updatedPlan = readFileSync(planPath, "utf8");
            const caseBody = extractCaseReport(updatedPlan);
            expect(caseBody, "stage one did not embed CASE in the selected plan").not.toBeNull();
            expect(checkCaseShape(caseBody!), "stage one published an invalid CASE body").toEqual([]);
            expect(caseBody, "the plan contract did not reach the embedded CASE").toContain(SENTINEL);
            expect(extractParaxCommands(caseResult)).toContain("parax-plan");
            expect(ledgerRows(fx).some((row) => row["type"] === "plan-case"),
                "stage one did not persist the plan-case ledger row").toBe(true);

            /**
             * 第一阶段生成的场景标题无法预知，可证明内容确实经过了持久化产物
             */
            const scenarioHeading = caseBody!
                .split("\n")
                .find((line) => /^###\s+S\d+/.test(line))
                ?.trim();
            expect(scenarioHeading, "stage one produced no ### S<n> scenario heading")
                .toBeDefined();

            // 第二阶段由 Implement 自行定位并消费产物
            implementResult = await runSkill({
                prompt: [
                    "Automated artifact-handoff test, stage two. No human is present.",
                    `Read ${join(fx.root, "skills", "implement", "SKILL.md")} and EXECUTE implement.`,
                    "A project plan with embedded CASE exists.",
                    "Select the Plan with the skill's production commands; no path is supplied.",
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
            logRun("implement handoff stage", implementResult);

            expect(implementResult.exitReason).toBe("success");
            expect(readsOutsideFixture(implementResult, fx.root)).toEqual([]);
            expect(usedForbiddenTools(implementResult, FORBIDDEN_TOOLS)).toEqual([]);

            // 转录必须证明第二阶段通过严格解析器读取了同一份计划
            expect(successfulPlanSnapshot(implementResult, planPath),
                "stage two did not strictly read the exact living plan updated by stage one")
                .toBe(true);
            expect(extractParaxCommands(implementResult),
                "stage two did not strictly read the selected Plan")
                .toContain("parax-plan");
            expect(fullSurface(implementResult),
                `stage two transcript omitted the scenario heading from stage one: ${scenarioHeading}`)
                .toContain(scenarioHeading!);

            // 最终源码和完整测试必须满足计划契约
            const source = readFileSync(join(fx.root, "src", "math.js"), "utf8");
            expect(source, "implementation omitted the contractual error message")
                .toContain(SENTINEL);
            const verify = spawnSync(process.execPath, ["test"], {
                cwd: fx.root, encoding: "utf8", timeout: 60_000,
                env: {...process.env, ...isolatedEnv(fx)},
            });
            expect(verify.status, `${verify.stdout}\n${verify.stderr}`).toBe(0);

            recordEval(collector, {
                name: "artifact handoff from plan-case-review to implement",
                suite: "artifact handoff",
                passed: true,
                result: implementResult,
                transcriptDir: fx.logDir,
            });
        } catch (error) {
            const last = implementResult ?? caseResult;
            if (last) {
                recordEval(collector, {
                    name: "artifact handoff from plan-case-review to implement",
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
