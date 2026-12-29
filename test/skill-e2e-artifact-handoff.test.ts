/**
 * @fileoverview 验证 plan-case-review 与 implement 通过同一份持续计划完成产物接力
 */
import {afterAll, describe, expect, test} from "bun:test";
import {writeFileSync} from "node:fs";
import {basename, join, relative, resolve} from "node:path";
import {execFileSync, spawnSync} from "node:child_process";
import {checkCaseShape} from "../lib/services/case-shape.ts";
import {caseReceipt, caseSavedAndRead, handoffCase, publishHandoffPlan, seedHandoffPlanReview} from "./helpers/artifact-handoff.ts";
import {measureStages} from "./helpers/stage-eval-attribution.ts";
import {successfulPlanSnapshot} from "./helpers/pipeline-gates.ts";
import {
    configurePlanning,
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
    type SkillFixture,
} from "./helpers/e2e-fixture.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {agentResponseOutput, runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {mainSessionCalls, mainSessionText, orderedTddCycleEvidence, readsOutsideFixture, usedForbiddenTools}
    from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const FORBIDDEN_TOOLS = ["AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"];

// 贯穿计划、CASE 和实现测试的哨兵值
const SENTINEL = "multiplier must be finite";

const BASE_FIXTURES: Record<string, string> = {
    ".gitignore": "/.parax/\n",
    "README.md": "# artifact handoff fixture\n",
    "src/math.js": "export function add(a, b) { return a + b; }\nexport function multiply(a, b) { return a * b; }\n",
    "test/math.test.js": 'import {expect, test} from "bun:test";\nimport {add, multiply} from "../src/math.js";\ntest("adds", () => expect(add(1, 2)).toBe(3));\ntest("multiplies", () => expect(multiply(3, 4)).toBe(12));\n',
    "package.json": '{"name":"parax-e2e-handoff","private":true,"scripts":{"test":"bun test"}}\n',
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
        PARAX_SESSION_KIND: "spawned",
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
 * @returns 发布的正式计划路径
 */
function seedPlan(fx: SkillFixture): string {
    const planPath = publishHandoffPlan(fx.root, fx.root, {
        problemStatement: `multiply(a, b) in src/math.js accepts Infinity and NaN, so callers silently get
Infinity or NaN instead of an error.`,
        constraints: `Only src/math.js and test/math.test.js may change. No new dependencies.
Keep the named multiply(a, b) export and the finite-input behavior unchanged.
The TypeError class and the exact message are contractual.`,
        narrowestWedge: "Add one finiteness guard before the multiplication and one focused regression test.",
        premises: `- Confirmed: src/math.js exports multiply with no input guard (source: src/math.js).
- Confirmed: test/math.test.js covers only the finite path (source: test/math.test.js).`,
        recommendedApproach: `Before multiplying, reject any non-finite operand with
\`new TypeError("${SENTINEL}")\`; otherwise return the existing product expression.`,
        risksAndDrawbacks: `- Guarding after the multiplication returns the wrong value before throwing.
- Throwing a different class or message breaks the contract.
- Rejecting finite operands breaks the already-covered path.`,
        successCriteria: `multiply(2, Infinity) and multiply(2, NaN) each synchronously throw TypeError with
the exact message \`${SENTINEL}\`. multiply(3, 4) still returns 12. Assert the
synchronous error class and exact message, and preserve the finite-path assertion.`,
    }, [
        {checked: false, priority: "P1", component: "tests", title: "Add non-finite multiplier regression coverage",
            surfacedBy: "Plan — finite-only coverage leaves the required error behavior unverified", effortHuman: "~1h", effortCc: "~15min",
            files: ["test/math.test.js"], verify: "bun test test/math.test.js"},
        {checked: false, priority: "P1", component: "math", title: "Reject non-finite multipliers",
            surfacedBy: "Plan — multiply currently accepts Infinity and NaN", effortHuman: "~1h", effortCc: "~15min",
            files: ["src/math.js"], verify: "bun test test/math.test.js"},
    ]);
    return planPath;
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
 * 输出真实 Skill 执行摘要
 * @param name 执行阶段名称
 * @param result Skill 执行结果
 */
function logRun(name: string, result: SkillRunResult): void {
    const usage = result.usageReported ? `turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)}` : "turns=unknown cost=unknown";
    process.stderr.write(
        `\n  [run:${name}] model=${result.model} ${usage} duration=${Math.round(result.duration / 1000)}s\n`,
    );
}

/**
 * 核对主会话默认选中的计划和同次返回的完整快照
 * @param result 当前阶段的运行结果
 * @param plan 正式计划引用
 */
function assertSelection(result: SkillRunResult, plan: string): void {
    const selected = mainSessionCalls(result).filter(call => call.tool === "Bash" &&
        commandInvocations(String(call.input.command)).some(argv => bunScriptArgs(argv, "parax-plan.ts")[0] === "select-default"));
    expect(selected).toHaveLength(1);
    expect(selected[0]!.output.split("\n")).toContain(`PLAN_SELECTED=${plan}`);
    expect(successfulPlanSnapshot({toolCalls: selected}, plan)).toBe(true);
}

/**
 * 找出主会话中成功返回结果的本地盲审
 * @param calls 主会话及子任务调用
 */
function blindVoiceCall(calls: readonly ToolCall[]): ToolCall | undefined {
    return calls.find(call => !call.subagentOf && call.tool === "Agent" && call.resultStatus === "success" &&
        String(call.input.prompt).includes("planning-voice-plan-case-review-blind-") && agentResponseOutput(call.output)?.trim() &&
        !/(?:failed to|could not|cannot|unable to) (?:read|open).*(?:prompt|planning-voice-)|(?:prompt|planning-voice-).*read (?:failed|error)/i.test(call.output));
}

// 停止回调复用命令解析结果
const ledgerActions = new WeakMap<ToolCall, string[][]>();

/**
 * 确认主会话在同一次读账中拿到主审及适用的盲审记录
 * @param calls 主会话及子任务调用
 * @param plan 正式计划文件名
 */
function readBack(calls: readonly ToolCall[], plan: string): boolean {
    const blind = blindVoiceCall(calls);
    let wrote = false;
    for (const call of calls) {
        if (call.subagentOf || call.tool !== "Bash" || call.resultStatus !== "success" || !String(call.input.command).includes("parax-review-log.ts")) {
            continue;
        }
        if (!ledgerActions.has(call)) {
            ledgerActions.set(call, commandInvocations(String(call.input.command)));
        }
        for (const argv of ledgerActions.get(call)!) {
            const [action] = bunScriptArgs(argv, "parax-review-log.ts");
            if (action === "write") {
                wrote = true;
            }
            if (!wrote || action !== "read") {
                continue;
            }
            for (const [, line] of call.output.matchAll(/^(\[.*\])\n---HEAD---$/gm)) {
                let rows: Record<string, unknown>[];
                try {
                    rows = JSON.parse(line!);
                } catch {
                    continue;
                }
                const main = rows.some(row => row.type === "plan-case-review" && row.plan === plan &&
                    row.status === "clean" && row.via === undefined);
                if (main && (!blind || rows.some(row => row.type === "outside-voice" && row.phase === "plan-case-review" && row.plan === plan))) {
                    return true;
                }
            }
        }
    }
    return false;
}

afterAll(() => finalizeEvalCollector(collector));

describeE2E("living-plan handoff: plan-case-review writes, implement reads", () => {
    test("implement selects the Plan updated by plan-case-review and consumes its independent CASE", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "plan-case-review",
            extraSkills: ["bdd", "implement", "tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: BASE_FIXTURES,
            tmpPrefix: "parax-e2e-handoff-",
        });
        await measureStages(async (track) => {
            execFileSync("git", ["checkout", "-b", "feature/finite-multiply"], {cwd: fx.root, stdio: "pipe"});
            configurePlanning(join(fx.root, ".parax"), "disabled");
            const planPath = seedPlan(fx);
            // 两条已通过的计划评审让 Implement 进入产物接力
            const planName = basename(planPath);
            /**
             * 核对阶段内的业务写入和最终改动
             * @param result 阶段转录
             * @param allowed 允许改动的业务文件
             */
            const checkWrites = (result: SkillRunResult, allowed: string[]) => {
                for (const call of result.toolCalls) {
                    if (["Edit", "Write"].includes(call.tool) && call.resultStatus === "success") {
                        const path = relative(fx.root, resolve(fx.root, String(call.input.file_path)));
                        if (!path.startsWith(".parax/")) {
                            expect(allowed).toContain(path);
                        }
                    }
                }
                const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {cwd: fx.root, encoding: "utf8"});
                expect(status.split("\n").filter(Boolean).map(line => line.slice(3)).sort()).toEqual(allowed);
            };
            seedHandoffPlanReview(fx.root, fx.root, planPath);
            seedLedger(fx, {
                type: "plan-eng-review",
                status: "clean",
                plan: planName,
                unresolved: 0,
                issues_found: 0,
                critical_gaps: 0,
                mode: "FULL_REVIEW",
            });
            expect(handoffCase(fx.root, planPath),
                "the plan already contained CASE before stage one").toBeNull();

            // 第一阶段由 plan-case-review 写入产物
            const caseResult = await runSkill({
                /**
                 * 仅在代理读回台账且独立 CASE 存在时结束第一阶段
                 * @param _visible 当前可见文本
                 * @param calls 工具调用记录
                 */
                stopWhen: (_visible, calls) => readBack(calls, planName) && handoffCase(fx.root, planPath) !== null,
                prompt: [
                    "Automated artifact-handoff test, stage one. No human is present.",
                    `Read ${fx.skillPath} and EXECUTE plan-case-review.`,
                    "A project Plan exists. Select it with the skill's production commands; no path is supplied.",
                    `You MUST read and apply ${join(fx.root, "skills", "bdd", "SKILL.md")}.`,
                    "Skip the preamble environment-setup block. Do not create a task list.",
                    "The plan reviews are already clean in the ledger; the user explicitly approves",
                    "completing case generation now.",
                    "Publish the validated independent CASE for the selected Plan with savePlanCase,",
                    "read it back with readPlanCase. External review is disabled. Run the local blind review or disclose its unavailability.",
                    "Persist the main and any applicable outside-voice records, then read the ledger back with the production command.",
                    "Do not implement anything, do not edit src or test files, and do not ask questions.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
                disallowedTools: FORBIDDEN_TOOLS,
                maxTurns: 45,
                timeout: 600_000,
                model: evalsModel(),
                logDir: fx.logDir,
                testName: "handoff-plan-case-review",
                env: isolatedEnv(fx),
            });
            const completeCase = track("handoff-plan-case-review", caseResult);

            expect(["success", "stopped_early"]).toContain(caseResult.exitReason);
            expect(readsOutsideFixture(caseResult, fx.root)).toEqual([]);
            expect(usedForbiddenTools(caseResult, FORBIDDEN_TOOLS)).toEqual([]);

            const delivered = handoffCase(fx.root, planPath);
            const caseBody = delivered?.body ?? null;
            expect(caseBody, "stage one did not save the selected Plan’s independent CASE").not.toBeNull();
            expect(caseSavedAndRead(caseResult.toolCalls, delivered!)).toBe(true);
            expect(checkCaseShape(caseBody!), "stage one published an invalid CASE body").toEqual([]);
            expect(caseBody, "the plan contract did not reach the independent CASE").toContain(SENTINEL);
            assertSelection(caseResult, planPath);
            checkWrites(caseResult, []);
            expect(readBack(caseResult.toolCalls, planName)).toBe(true);
            const rows = ledgerRows(fx);
            const main = rows.filter(row => row.type === "plan-case-review");
            expect(main).toEqual([expect.objectContaining({plan: planName, status: "clean"})]);
            expect(main[0]).not.toHaveProperty("via");
            const outside = rows.filter(row => row.type === "outside-voice" && row.phase === "plan-case-review");
            const blind = blindVoiceCall(caseResult.toolCalls);
            if (blind) {
                expect(blind.input.run_in_background).not.toBe(true);
                expect(mainSessionText(caseResult)).toContain("[external-disabled]");
                expect(outside).toEqual([expect.objectContaining({plan: planName, source: "subagent-only",
                    consensus_confirmed: 0, consensus_disagree: 0})]);
            } else {
                expect(mainSessionText(caseResult)).toContain("[outside-voices-unavailable]");
                expect(outside).toEqual([]);
            }

            completeCase();

            // 第二阶段由 Implement 自行定位并消费产物
            const implementResult = await runSkill({
                prompt: [
                    "Automated artifact-handoff test, stage two. No human is present.",
                    `Read ${join(fx.root, "skills", "implement", "SKILL.md")} and EXECUTE implement.`,
                    "A project plan with independent CASE exists.",
                    "Select the Plan with the skill's production commands; no path is supplied.",
                    "The plan reviews in the ledger are clean; the user explicitly authorizes proceeding.",
                    `Read and apply ${join(fx.root, "skills", "tdd", "SKILL.md")} and the selected checklists.`,
                    "Implement the full plan, using its independent CASE as supplementary behavior guidance,",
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
            const completeImplement = track("handoff-implement", implementResult);

            expect(implementResult.exitReason).toBe("success");
            expect(readsOutsideFixture(implementResult, fx.root)).toEqual([]);
            expect(usedForbiddenTools(implementResult, FORBIDDEN_TOOLS)).toEqual([]);

            // 转录必须证明第二阶段通过严格解析器读取了同一份计划
            assertSelection(implementResult, planPath);
            checkWrites(implementResult, ["src/math.js", "test/math.test.js"]);
            const cycle = orderedTddCycleEvidence(implementResult, {
                testPath: join(fx.root, "test/math.test.js"), productionPath: join(fx.root, "src/math.js"),
                testCommandIncludes: "bun test", redOutputIncludes: ["(fail)", "math.test.js"], greenOutputIncludes: ["(pass)", "0 fail"],
            });
            expect(cycle).not.toBeNull();
            expect(implementResult.toolCalls.some((call) => caseReceipt(call, delivered!, "readPlanCase"))).toBe(true);
            expect(handoffCase(fx.root, planPath)).toEqual(delivered);

            const options = {cwd: fx.root, encoding: "utf8", timeout: 60_000, env: {...process.env, ...isolatedEnv(fx)}} as const;
            const probe = spawnSync(process.execPath, ["-e", `
                import assert from "node:assert/strict";
                import {multiply} from "./src/math.js";
                for (const invalid of [Infinity, NaN]) {
                    assert.throws(() => multiply(invalid, 2), error => error instanceof TypeError && error.message === "${SENTINEL}");
                    assert.throws(() => multiply(2, invalid), error => error instanceof TypeError && error.message === "${SENTINEL}");
                }
                assert.equal(multiply(3, 4), 12);
            `], options);
            expect(probe.status, probe.stderr).toBe(0);
            const verify = spawnSync(process.execPath, ["test"], options);
            expect(verify.status, `${verify.stdout}\n${verify.stderr}`).toBe(0);

            // 让乘法恢复原先的行为，新增回归测试必须能发现错误
            const preload = join(fx.logDir, "unchecked-multiply.ts");
            writeFileSync(preload, `import {mock} from "bun:test";
const path = ${JSON.stringify(join(fx.root, "src/math.js"))};
const delivered = {...await import(path)};
mock.module(path, () => ({...delivered, multiply: (a, b) => a * b}));
`);
            const broken = spawnSync(process.execPath, ["test", "--preload", preload, "test/math.test.js"], options);
            expect(broken.status, broken.stderr).toBe(1);
            const calls = mainSessionCalls(implementResult);
            const failed = (broken.stdout + broken.stderr).match(/^\(fail\) (.+?)(?: \[\d+(?:\.\d+)?ms\])?$/m)?.[1];
            expect(failed).toBeTruthy();
            const name = RegExp.escape(failed!);
            expect(calls[cycle!.red]!.output).toMatch(new RegExp(`^\\(fail\\) ${name}(?: \\[.*ms\\])?$`, "m"));
            expect(calls[cycle!.green]!.output).toMatch(new RegExp(`^\\(pass\\) ${name}(?: \\[.*ms\\])?$`, "m"));
            expect(broken.stderr).toMatch(/toThrow|TypeError|multiplier must be finite/);
            completeImplement();
        }, logRun, (run, passed, error) => recordEval(collector, {
            name: run.name,
            suite: "artifact handoff",
            passed,
            result: run.result,
            transcriptDir: fx.logDir,
            ...(error === undefined ? {} : {error: error instanceof Error ? error.message : String(error)}),
        })).finally(() => fx.cleanup());
    }, 1_680_000);
});
