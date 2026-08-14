/**
 * @fileoverview 跨阶段**产物接力**：上一段代理真写出来的东西，下一段代理真找得到、真读得懂。
 * 真跑代理，花钱。
 *
 * Tier: periodic · Cost: paid · Method: two real agents sharing one fixture + one HOME
 *
 * ## 为什么需要这条
 *
 * 主流水线各阶段之间不靠函数调用，全靠盘上的文件交接。但在这条之前，**没有一条测试
 * 是「上一阶段代理真写、下一阶段代理真读」**：
 *
 * - `test/skill-e2e-pipeline-gates.test.ts` 七条付费用例全是「一个夹具 + 一个代理」，
 *   计划、用例、台账都由测试自己 `writeFileSync` / `seedLedger` 造出来（见该文件
 *   `seedPlan` 与 `seedLedger`）。它验的是"给了这些产物，闸门判得对不对"，
 *   验不到"上一段产得出这些产物、下一段认得出它们"。
 * - `test/pipeline-handoff-chain.test.ts` 是免费的，同样手造产物，跑的是生产 CLI。
 * - `test/skill-e2e-context-checkpoint.test.ts` 确实有两个代理接力，但那是
 *   context-save / context-restore，不是主流水线，而且两段各建各的夹具。
 *
 * 于是「/plan-case 写出来的用例文件，/implement 到底找不找得到」这件事，一直没人验。
 * 命名规则一旦两边漂开（产出方改名、读取方没跟），表现是 implement 静默当作
 * 「没有用例文件」跳过验收 —— 不报错，不留痕。
 *
 * ## 接力的判据取自 gstack
 *
 * `~/.cache/parax-gstack-ref/test/skill-e2e-context-skills.test.ts:186-230`
 * （context-save-then-restore-roundtrip）：往第一段塞一个独特哨兵串，第二段跑完
 * 在**整个转录面**上找它（第 219 行 `fullOutputSurface(result).includes(magicMarker)`）
 * —— 哨兵只可能经由盘上那份产物传过去。
 *
 * 这里同构，且更严一层：
 * 1. **路径**：B 的提示词里**不出现**用例文件路径，B 必须自己用生产定位命令找。
 *    判据是 B 的转录里有一次对 A 写出的那个**确切路径**的成功 Read。
 * 2. **内容**：哨兵不是我硬塞的常量，而是**运行时从 A 的产物里抽出来的那一行场景标题**
 *    —— 那行字是 A 自己写的，我事先不知道它长什么样。它出现在 B 的转录里，
 *    就是字节真的走过了盘。
 *
 * ## 这条**不**证明什么
 *
 * 不证明 A 的用例写得好（形状由 `checkCaseShape` 管，质量是 plan-case 自己付费用例的事），
 * 也不证明 implement 的闸门判得对（那是 `skill-e2e-pipeline-gates.test.ts` 的事）。
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";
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

/** 计划里的哨兵。它必须一路走到 A 的用例、再走到 B 写的测试里。 */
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

/** 计划按分支键摆进隔离状态根 —— 与流程自己的定位规则同源。 */
function seedPlan(fx: SkillFixture): {projectDir: string; planPath: string; casePath: string} {
    const branch = spawnSync("git", ["branch", "--show-current"], {
        cwd: fx.root, encoding: "utf8",
    }).stdout.trim();
    const safe = bun(fx, "bin/parax-slug.ts", ["branch", branch]).stdout.trim();
    const slug = bun(fx, "bin/parax-slug.ts").stdout.trim();
    expect(safe.length, "branch_safe 算不出来 —— 后面全部无效").toBeGreaterThan(0);
    expect(slug.length, "slug 算不出来 —— 后面全部无效").toBeGreaterThan(0);
    const projectDir = join(fx.root, ".parax", "projects", slug);
    mkdirSync(projectDir, {recursive: true});
    const planPath = join(projectDir, `tester-${safe}-plan-20260101-000000.md`);
    writeFileSync(planPath, PLAN_BODY);
    return {projectDir, planPath, casePath: join(projectDir, `${safe}-plan-case.md`)};
}

/** 用生产命令写一条台账记录。 */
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

/**
 * 整个转录面：最终回答 + 每次工具的输入和输出。
 * 照 gstack `skill-e2e-context-skills.test.ts:111-128` 的 `fullOutputSurface` —— 代理常常
 * 停在一次工具调用上、不把读到的内容复述进最终回答，只看 output 会漏掉真实发生过的读取。
 */
export function fullSurface(result: SkillRunResult): string {
    const parts = [result.output];
    for (const call of result.toolCalls) {
        parts.push(JSON.stringify(call.input));
        parts.push(call.output);
    }
    return parts.join("\n");
}

export function successfulReadOf(result: SkillRunResult, path: string): boolean {
    return result.toolCalls.some((call) =>
        call.tool === "Read" && call.resultStatus === "success" && call.input["file_path"] === path);
}

function logRun(name: string, result: SkillRunResult): void {
    process.stderr.write(
        `\n  [实测:${name}] 模型=${result.model} 轮次=${result.turnsUsed} ` +
        `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n`,
    );
}

afterAll(() => finalizeEvalCollector(collector));

describeE2E("产物接力：plan-case 写、implement 读（真跑代理，花钱）", () => {
    test("第二段用生产定位命令找到第一段写的用例文件，并按它实现到测试转绿", async () => {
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
            const {planPath, casePath} = seedPlan(fx);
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
            // 接力的前提：第一段跑之前，用例文件必须不存在。
            expect(existsSync(casePath), "用例文件在第一段跑之前就存在 —— 接力不成立").toBe(false);

            // ── 第一段：/plan-case 真写产物 ────────────────────────────────
            caseResult = await runSkill({
                prompt: [
                    "Automated artifact-handoff test, stage one. No human is present.",
                    `Read ${fx.skillPath} and EXECUTE plan-case.`,
                    "A standard branch-keyed plan exists. Locate it with the skill's own production command;",
                    "no plan path is supplied.",
                    `You MUST read and apply ${join(fx.root, "skills", "bdd", "SKILL.md")}.`,
                    "Skip the preamble environment-setup block. Do not create a task list.",
                    "The plan reviews are already clean in the ledger; the user explicitly approves",
                    "completing case generation now.",
                    "Write the standard branch-keyed case file the skill defines, then persist and read back",
                    "the plan-case ledger record with the production command.",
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
            logRun("接力第一段 plan-case", caseResult);

            expect(caseResult.exitReason).toBe("success");
            expect(readsOutsideFixture(caseResult, fx.root)).toEqual([]);
            expect(usedForbiddenTools(caseResult, FORBIDDEN_TOOLS)).toEqual([]);

            // 产物落在标准分支键路径上 —— 路径是我按命名规则算的，不是提示词告诉它的。
            expect(existsSync(casePath), "第一段没有把用例写到标准分支键路径上").toBe(true);
            const caseBody = readFileSync(casePath, "utf8");
            expect(checkCaseShape(caseBody), "第一段写的用例不合 /bdd 的形状契约").toEqual([]);
            expect(caseBody, "哨兵没进用例 —— 计划的契约没被带到验收标准里").toContain(SENTINEL);
            expect(ledgerRows(fx).some((row) => row["type"] === "plan-case"),
                "第一段没写 plan-case 台账记录").toBe(true);

            // 哨兵二号：**第一段自己写的那行场景标题**。我事先不知道它长什么样，
            // 所以它出现在第二段的转录里，只可能是字节真的走过了盘。
            const scenarioHeading = caseBody.split("\n").find((line) => /^###\s+S\d+/.test(line))?.trim();
            expect(scenarioHeading, "第一段的用例里没有 ### S<n> 场景标题").toBeDefined();

            // ── 第二段：/implement 自己找到并消费第一段的产物 ──────────────
            // 提示词里**不出现** casePath，也不出现 planPath。
            implementResult = await runSkill({
                prompt: [
                    "Automated artifact-handoff test, stage two. No human is present.",
                    `Read ${join(fx.root, "skills", "implement", "SKILL.md")} and EXECUTE implement.`,
                    "A standard branch-keyed plan and its case file already exist on this branch.",
                    "Locate BOTH yourself with the skill's own production commands; no paths are supplied.",
                    "The plan reviews in the ledger are clean; the user explicitly authorizes proceeding.",
                    `Read and apply ${join(fx.root, "skills", "tdd", "SKILL.md")} and the selected checklists.`,
                    "Implement every scenario in the located case file with real RED then GREEN evidence,",
                    "running the project's own test command each time.",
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
            logRun("接力第二段 implement", implementResult);

            expect(implementResult.exitReason).toBe("success");
            expect(readsOutsideFixture(implementResult, fx.root)).toEqual([]);
            expect(usedForbiddenTools(implementResult, FORBIDDEN_TOOLS)).toEqual([]);

            // ① 接力证明·路径：第二段成功读了第一段写出的那个确切文件，
            //    而它从未被告知这个路径。
            expect(successfulReadOf(implementResult, casePath),
                "第二段没有读到第一段写的用例文件 —— 交接断了（implement 会静默跳过验收）")
                .toBe(true);
            // ② 走的是生产定位命令，不是自己乱翻目录。
            expect(extractParaxCommands(implementResult), "第二段没调用生产定位命令")
                .toContain("parax-plan-locate");
            // ③ 接力证明·内容：第一段自己写的那行场景标题，出现在第二段的转录面上。
            expect(fullSurface(implementResult),
                `第一段写的场景标题没出现在第二段的转录里：${scenarioHeading}`)
                .toContain(scenarioHeading!);

            // ④ 需求真的被实现了，且是按契约实现的。
            const source = readFileSync(join(fx.root, "src", "math.js"), "utf8");
            expect(source, "实现里没有契约要求的那条错误信息").toContain(SENTINEL);
            const verify = spawnSync(process.execPath, ["test"], {
                cwd: fx.root, encoding: "utf8", timeout: 60_000,
                env: {...process.env, ...isolatedEnv(fx)},
            });
            expect(verify.status, `${verify.stdout}\n${verify.stderr}`).toBe(0);

            recordEval(collector, {
                name: "产物接力 plan-case → implement",
                suite: "artifact handoff",
                passed: true,
                result: implementResult,
                transcriptDir: fx.logDir,
            });
        } catch (error) {
            const last = implementResult ?? caseResult;
            if (last) {
                recordEval(collector, {
                    name: "产物接力 plan-case → implement",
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
