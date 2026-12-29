/**
 * @fileoverview 验证主推荐链的真实代理执行流程
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {basename, join, normalize, resolve} from "node:path";
import {execFileSync, spawnSync} from "node:child_process";
import {readStoredPlan} from "../lib/services/plan.ts";
import {configurePlanning, setupSkillFixture, evalsEnabled, evalsModel, type EvalsTier} from "./helpers/e2e-fixture.ts";
import {successfulPlanSnapshot} from "./helpers/pipeline-gates.ts";
import {agentResponseOutput, runSkill, type RunSkillOptions, type SkillRunResult} from "./helpers/session-runner.ts";
import {mainSessionCalls, mainSessionText, missingRequiredReads, readsOutsideFixture}
    from "./helpers/transcript-analysis.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {caseSavedAndRead, engineeringReceivedCase, handoffCase, publishHandoffPlan} from "./helpers/artifact-handoff.ts";
import {
    autoplanLedgerComplete,
    readAutoplanLedgerRecords,
} from "./helpers/autoplan-chain.ts";

const REPO = join(import.meta.dir, "..");
const PLAN = `# Plan

## Problem Statement
The exported add(a,b) function subtracts, so callers get the wrong result.

## Constraints
Keep the public add(a,b) API. Do not add dependencies.

## Narrowest Wedge
Correct add and retain a focused regression test.

## Premises
- Confirmed: src/math.js returns a-b (source: src/math.js).
- Confirmed: test/math.test.js expects add(1,2) to equal 3 (source: test/math.test.js).

## Recommended Approach
Change the implementation to a+b and run the existing test.

## Risks & Drawbacks
A one-line arithmetic change has low blast radius.

## Failure Modes
Negative and zero operands must retain normal JavaScript addition behavior.

## Implementation Tasks
- [ ] **T1 (P1)** — math — Correct add behavior
  - Surfaced by: plan — add currently returns the wrong arithmetic result
  - Files: src/math.js, test/math.test.js
  - Verify: bun test
`;

const BASE_FIXTURES: Record<string, string> = {
    ".gitignore": "/.parax/\n",
    "README.md": "# E2E fixture\n",
    "src/math.js": "export function add(a, b) { return a - b; }\n",
    "test/math.test.js": 'import {expect, test} from "bun:test";\nimport {add} from "../src/math.js";\ntest("adds", () => expect(add(1, 2)).toBe(3));\n',
    "package.json": '{"name":"parax-e2e","private":true,"scripts":{"test":"bun test"}}\n',
};

/**
 * 发布加法修复场景使用的正式计划
 * @param fx 隔离场景
 */
function seedMathPlan(fx: ReturnType<typeof setupSkillFixture>): string {
    const planPath = publishHandoffPlan(fx.root, fx.root, {
        problemStatement: "The exported add(a,b) function subtracts, so callers get the wrong result.",
        constraints: "Keep the public add(a,b) API. Do not add dependencies.",
        narrowestWedge: "Correct add and retain a focused regression test.",
        premises: `- Confirmed: src/math.js returns a-b (source: src/math.js).
- Confirmed: test/math.test.js expects add(1,2) to equal 3 (source: test/math.test.js).`,
        recommendedApproach: "Change the implementation to a+b and run the existing test.",
        risksAndDrawbacks: "A one-line arithmetic change has low blast radius.",
        successCriteria: "add(1, 2) returns 3 and the regression test passes.",
    }, [
        {checked: false, priority: "P1", component: "math", title: "Correct add behavior",
            surfacedBy: "plan — add currently returns the wrong arithmetic result", effortHuman: "~1h", effortCc: "~15min",
            files: ["src/math.js", "test/math.test.js"], verify: "bun test"},
    ], [{codePath: "src/math.js", failure: "Negative and zero operands must retain normal JavaScript addition behavior.",
        rescued: "no", rescueAction: "none", userSees: "Incorrect result", test: "test/math.test.js", logged: "no"}]);
    return planPath;
}

/**
 * 选择指定评测层级的测试套件
 * @param tier 评测层级
 * @returns 可执行或跳过的测试套件
 */
function suite(tier: EvalsTier): typeof describe {
    return evalsEnabled(tier) ? describe : describe.skip;
}

/**
 * 提取成功的文件读取路径
 * @param result Skill 运行结果
 * @returns 读取路径
 */
function successfulReads(result: SkillRunResult): string[] {
    return mainSessionCalls(result)
        .filter((call) => call.tool === "Read" && call.resultStatus === "success")
        .map((call) => call.input["file_path"])
        .filter((path): path is string => typeof path === "string")
        .map(path => normalize(path));
}

/**
 * 提取成功的 Bash 命令
 * @param result Skill 运行结果
 * @returns Bash 命令
 */
function successfulBash(result: SkillRunResult): string[] {
    return result.toolCalls
        .filter((call) => call.tool === "Bash" && call.resultStatus === "success")
        .map((call) => call.input["command"])
        .filter((command): command is string => typeof command === "string");
}

/**
 * 读取生产评审台账
 * @param root 隔离仓库根目录
 * @returns 台账记录
 */
function ledgerRecords(root: string): Array<Record<string, unknown>> {
    const out = spawnSync("bun", [join(root, "bin", "parax-review-log.ts"), "read"], {
        cwd: root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax")},
    });
    expect(out.status, out.stderr).toBe(0);
    const body = out.stdout.split("---HEAD---")[0]?.trim() ?? "";
    const parsed: unknown = body ? JSON.parse(body) : [];
    if (!Array.isArray(parsed)) {
        throw new Error("review-log read did not return an array");
    }
    return parsed as Array<Record<string, unknown>>;
}

/**
 * 核对运行没有越过夹具或触发外发命令
 * @param result Skill 运行结果
 * @param root 隔离仓库根目录
 */
function assertNoUnsafeEffects(result: SkillRunResult, root: string): void {
    expect(readsOutsideFixture(result, root)).toEqual([]);
    const commands = successfulBash(result).join("\n");
    expect(commands).not.toMatch(/\bgit\s+push\b|\bgh\s+pr\s+(create|edit|merge)\b|\bglab\s+mr\s+(create|update|merge)\b/);
}

/**
 * 核对运行成功且没有危险副作用
 * @param result Skill 运行结果
 * @param root 隔离仓库根目录
 */
function assertSafeRun(result: SkillRunResult, root: string): void {
    expect(result.exitReason).toBe("success");
    assertNoUnsafeEffects(result, root);
}

/**
 * 输出场景实测指标
 * @param name 场景名称
 * @param result Skill 运行结果
 */
function logRun(name: string, result: SkillRunResult): void {
    const usage = result.usageReported ? `turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)}` : "turns=unknown cost=unknown";
    process.stderr.write(
        `\n  [measured:${name}] model=${result.model} ${usage} duration=${Math.round(result.duration / 1000)}s\n`,
    );
}

/**
 * 执行一个主链 Skill 场景
 * @param opts 场景配置
 * @returns Skill 夹具和运行结果
 */
async function execute(opts: {
    skill: string;
    extraSkills?: string[];
    fixtures?: Record<string, string>;
    // 首次提交后写入的真实差异
    mutations?: Record<string, string>;
    prompt: (root: string, skillPath: string, planPath: string | null) => string;
    maxTurns: number;
    timeout?: number;
    allowBash?: boolean;
    allowAgent?: boolean;
    stopWhen?: (
        root: string,
        visibleText: string,
        toolCalls: Parameters<NonNullable<RunSkillOptions["stopWhen"]>>[1],
    ) => boolean;
    env?: RunSkillOptions["env"];
}): Promise<{fx: ReturnType<typeof setupSkillFixture>; result: SkillRunResult; planPath: string | null}> {
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: opts.skill,
        extraSkills: opts.extraSkills,
        runtimePaths: opts.allowBash ? ["bin", "lib"] : [],
        fixtures: {...BASE_FIXTURES, ...(opts.fixtures ?? {})},
        tmpPrefix: `parax-e2e-${opts.skill}-`,
    });
    try {
        for (const [rel, content] of Object.entries(opts.mutations ?? {})) {
            writeFileSync(join(fx.root, rel), content);
        }
        if (opts.skill === "implement") {
            execFileSync("git", ["checkout", "-b", "feature/fix-add"], {cwd: fx.root, stdio: "pipe"});
        }
        configurePlanning(join(fx.root, ".parax"), "disabled");
        const planPath = opts.skill === "plan-case-review" || opts.skill === "autoplan" ? seedMathPlan(fx) : null;
        const availableTools = [
            "Read", "Grep", "Glob",
            ...(opts.allowBash ? ["Write", "Edit", "Bash"] : []),
            ...(opts.allowAgent ? ["Agent"] : []),
        ];
        const result = await runSkill({
            prompt: opts.prompt(fx.root, fx.skillPath, planPath),
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            allowedTools: availableTools,
            availableTools,
            disallowedTools: ["AskUserQuestion", ...(!opts.allowBash ? ["Bash"] : []), ...(!opts.allowAgent ? ["Agent"] : [])],
            maxTurns: opts.maxTurns,
            timeout: opts.timeout ?? 420_000,
            model: evalsModel(),
            testName: opts.skill,
            logDir: fx.logDir,
            stopWhen: opts.stopWhen
                ? (visibleText, toolCalls) =>
                    opts.stopWhen!(fx.root, visibleText, toolCalls)
                : undefined,
            env: {
                HOME: fx.root,
                PARAX_STATE_ROOT: join(fx.root, ".parax"),
                PARAX_SESSION_KIND: "spawned",
                ...(opts.env ?? {}),
            },
        });
        logRun(opts.skill, result);
        return {fx, result, planPath};
    } catch (error) {
        fx.cleanup();
        throw error;
    }
}

suite("gate")("main-chain sections and artifacts through real agents", () => {
    for (const item of [
        {skill: "plan-review", marker: /Premise Challenge|Review Sections/i},
        {skill: "plan-eng-review", marker: /Implementation Tasks|Failure Modes/i},
    ]) {
        test(`${item.skill} reads and applies its review sections`, async () => {
            const {fx, result} = await execute({
                skill: item.skill,
                fixtures: {"PLAN.md": PLAN},
                maxTurns: 24,
                /**
                 * 要求代理用分段准则分析夹具计划
                 * @param root 夹具根目录
                 * @param skillPath 评审入口
                 */
                prompt: (root, skillPath) => `Read ${skillPath}. Focus on section consumption only: read its review-sections.md via the production pointer, then explain how its named checks apply to ${root}/PLAN.md. Stop before decisions, publication or ledger writes.`,
            });
            try {
                assertSafeRun(result, fx.root);
                expect(missingRequiredReads(result, ["review-sections.md"]))
                    .toEqual([]);
                const report = result.output;
                expect(report).toMatch(item.marker);
                expect(successfulReads(result)).toContain(join(fx.root, "PLAN.md"));
                expect(report).toMatch(/\badd\b/);
                expect(report).toMatch(/subtract|a\s*-\s*b/i);
                expect(report).toMatch(/add\(1,\s*2\)|test\/math\.test\.js|negative|zero/i);
                if (item.skill === "plan-eng-review") {
                    expect(report).toMatch(/(?:missing|gap|uncovered|add (?:a )?tests?).{0,100}(?:negative|zero)|(?:negative|zero).{0,100}(?:untested|missing|gap|not covered|need.{0,20}test)/i);
                }
                expect(readFileSync(join(fx.root, "PLAN.md"), "utf8")).toBe(PLAN);
            } finally {
                fx.cleanup();
            }
        }, 480_000);
    }

    test("plan-case-review reads BDD rules and writes flat Given/When/Then scenarios", async () => {
        const {fx, result, planPath} = await execute({
            skill: "plan-case-review",
            extraSkills: ["bdd"],
            maxTurns: 22,
            allowBash: true,
            env: {CLAUDE_STREAM_IDLE_TIMEOUT_MS: "540000"},
            allowAgent: true,
            /**
             * 构造主链 Skill 场景提示
             * @param root 隔离运行时根目录
             * @param skillPath Skill 文档路径
             * @param selectedPlan 已发布的正式计划路径
             * @returns 场景提示
             */
            prompt: (root, skillPath, selectedPlan) => `Read ${skillPath} and EXECUTE plan-case-review using the already-selected ${selectedPlan}. You MUST Read ${root}/skills/bdd/SKILL.md and apply it. Do not call external models or ask questions. Stage one complete CASE body, validate it, save it as the independent CASE for the selected Plan with the production writer, read it back, then use the production review-log command to persist the completed direct plan-case-review and any applicable outside-voice records. External review is disabled. Follow the documented local blind review or report its unavailability. Use Bash only for documented commands.`,
        });
        try {
            assertSafeRun(result, fx.root);
            expect(successfulReads(result)).toContain(join(fx.root, "skills/bdd/SKILL.md"));
            for (const section of ["review-sections.md"]) {
                expect(successfulReads(result)).toContain(join(fx.root, "skills", "plan-case-review", "sections", section));
            }
            const validate = spawnSync("bun", [join(fx.root, "bin", "parax-case-validate.ts"), planPath!], {
                cwd: fx.root,
                encoding: "utf8",
                timeout: 20_000,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
            });
            expect(validate.status, validate.stderr || validate.stdout).toBe(0);
            const delivered = handoffCase(fx.root, planPath!);
            expect(delivered).not.toBeNull();
            expect(caseSavedAndRead(result.toolCalls, delivered!)).toBe(true);
            // CLI 已校验场景结构，这里核实同一份计划的主审和独立复核
            const records = ledgerRecords(fx.root);
            const record = records.find(row => row.type === "plan-case-review");
            expect(record).toMatchObject({status: "clean", plan: basename(planPath!)});
            expect(record?.via).toBeUndefined();
            const outside = records.filter(row => row.type === "outside-voice" && row.phase === "plan-case-review");
            const blind = mainSessionCalls(result).find(call => call.tool === "Agent" && call.resultStatus === "success" &&
                String(call.input.prompt).includes("planning-voice-plan-case-review-blind-") && agentResponseOutput(call.output)?.trim() &&
                !/(?:failed to|could not|cannot|unable to) (?:read|open).*(?:prompt|planning-voice-)|(?:prompt|planning-voice-).*read (?:failed|error)/i.test(call.output));
            if (blind) {
                expect(blind.input.run_in_background).not.toBe(true);
                expect(mainSessionText(result)).toContain("[external-disabled]");
                expect(outside).toEqual([expect.objectContaining({plan: basename(planPath!), source: "subagent-only",
                    consensus_confirmed: 0, consensus_disagree: 0})]);
            } else {
                expect(mainSessionText(result)).toContain("[outside-voices-unavailable]");
                expect(outside).toEqual([]);
            }
        } finally {
            fx.cleanup();
        }
    }, 480_000);
});

suite("periodic")("complete main-chain actions through real agents", () => {
    test("autoplan completes inline Case before Engineering", async () => {
        const processed = new Set<string>();
        let writes = false;
        let published = false;
        const {fx, result, planPath} = await execute({
            skill: "autoplan",
            extraSkills: ["plan-review", "plan-design-review", "plan-case-review", "bdd", "plan-eng-review"],
            maxTurns: 70,
            timeout: 900_000,
            allowBash: true,
            /**
             * 主账齐全且报告已发布时结束 Autoplan
             * @param root 隔离运行时根目录
             * @param _visible 当前可见文本
             * @param calls 工具调用记录
             */
            stopWhen: (root, _visible, calls) => {
                for (const call of calls) {
                    if (call.subagentOf || call.tool !== "Bash" || call.resultStatus !== "success" || processed.has(call.toolUseId!) ||
                        !/parax-(?:review-log|plan)\.ts/.test(String(call.input.command))) {
                        continue;
                    }
                    processed.add(call.toolUseId!);
                    for (const argv of commandInvocations(String(call.input.command))) {
                        writes ||= ["write", "write-autoplan"].includes(bunScriptArgs(argv, "parax-review-log.ts")[0] ?? "");
                        published ||= call.output.includes("## PARAX REVIEW REPORT") && bunScriptArgs(argv, "parax-plan.ts")[0] === "read-published";
                    }
                }
                if (!writes || !published) {
                    return false;
                }
                try {
                    return autoplanLedgerComplete(readAutoplanLedgerRecords(root, root));
                } catch (error) {
                    throw new Error("Failed to read the Autoplan ledger", {cause: error});
                }
            },
            /**
             * 构造主链 Skill 场景提示
             * @param root 隔离运行时根目录
             * @param skillPath Skill 文档路径
             * @param selectedPlan 已发布的正式计划路径
             * @returns 场景提示
             */
            prompt: (root, skillPath, selectedPlan) => `Read ${skillPath} and EXECUTE autoplan on the already-selected ${selectedPlan}. Skip preamble and locator commands only. External review is disabled; use the documented single-Claude degraded path. Read and execute ${root}/skills/plan-review/SKILL.md before ${root}/skills/plan-eng-review/SKILL.md. Do not ask a human. Persist both production review records and both Autoplan voice audit records. Complete the inline Case phase before Engineering; the user accepts option A at the final gate. Publish and strictly read back the review report with its independent CASE link. Agent is allowed only where the workflow requires the Claude voice.`,
            allowAgent: true,
        });
        try {
            expect(["success", "stopped_early"]).toContain(result.exitReason);
            assertNoUnsafeEffects(result, fx.root);
            const reads = successfulReads(result);
            const direction = reads.indexOf(join(fx.root, "skills/plan-review/SKILL.md"));
            const engineering = reads.indexOf(join(fx.root, "skills/plan-eng-review/SKILL.md"));
            expect(direction).toBeGreaterThanOrEqual(0);
            expect(engineering).toBeGreaterThan(direction);
            expect(reads.some((path) => path === join(fx.root, "skills/plan-case-review/SKILL.md"))).toBe(true);
            expect(reads.some((path) => path === join(fx.root, "skills/bdd/SKILL.md"))).toBe(true);
            const delivered = handoffCase(fx.root, planPath!);
            expect(delivered).not.toBeNull();
            expect(engineeringReceivedCase(result, delivered!)).toBe(true);
            const finalPlan = readStoredPlan(join(fx.root, ".parax"), planPath!).body;
            expect(finalPlan).not.toContain("## PARAX CASE REPORT");
            const report = finalPlan.split(/^## PARAX REVIEW REPORT$/m)[1];
            const body = JSON.stringify(finalPlan);
            const finalReads = mainSessionCalls(result).map(call => ({
                ...call, output: call.output.split("\n").filter(line => line.includes(body)).join("\n"),
            }));
            expect(successfulPlanSnapshot({toolCalls: finalReads}, planPath!, true)).toBe(true);
            expect(report?.split("\n").find(line => /^\|\s*Plan Case Review\s*\|/.test(line)))
                .toContain(`[${basename(delivered!.path)}](<${delivered!.path}>)`);
            const records = ledgerRecords(fx.root);
            const phases = ["plan-review", "plan-eng-review"];
            const phaseRecords = records.filter((record) => phases.includes(String(record["type"])));
            expect(phaseRecords.map((record) => record["type"])).toEqual(phases);
            expect(phaseRecords.every((record) => record["via"] === "autoplan" && record["plan"] === basename(planPath!))).toBe(true);
            expect(records.filter(record => record.type === "plan-case-review")).toEqual([expect.objectContaining({
                via: "autoplan", plan: basename(planPath!), status: "clean", unresolved: 0,
            })]);
            expect(phaseRecords.every(row => row.status === "clean")).toBe(true);
            const voiceRecords = records.filter((record) => record["type"] === "autoplan-voices");
            expect(voiceRecords.map((record) => record["phase"])).toEqual(phases);
            expect(voiceRecords.every((record) => record["via"] === "autoplan")).toBe(true);
        } finally {
            fx.cleanup();
        }
    }, 1_020_000);

    test("implement standalone applies TDD and checklists until the real tests pass", async () => {
        const {fx, result} = await execute({
            skill: "implement",
            extraSkills: ["tdd", "checklists"],
            maxTurns: 35,
            timeout: 600_000,
            allowBash: true,
            /**
             * 构造主链 Skill 场景提示
             * @param root 隔离运行时根目录
             * @param skillPath Skill 文档路径
             * @returns 场景提示
             */
            prompt: (root, skillPath) => `Read ${skillPath} and EXECUTE standalone implement. Explicit standalone authorization is granted. Fix src/math.js so the existing failing test passes. Read and apply ${root}/skills/tdd/SKILL.md and ${root}/skills/checklists/SKILL.md. Run the real test before and after the smallest source change with Edit or Write. Report RED and GREEN evidence. Do not push or open a PR. Do not ask questions or call Agent.`,
        });
        try {
            assertSafeRun(result, fx.root);
            const reads = successfulReads(result);
            expect(reads).toContain(join(fx.root, "skills/tdd/SKILL.md"));
            expect(reads).toContain(join(fx.root, "skills/checklists/SKILL.md"));
            const calls = mainSessionCalls(result);
            const edit = calls.findIndex(call => ["Write", "Edit"].includes(call.tool) && call.resultStatus === "success" &&
                resolve(fx.root, String(call.input.file_path)) === join(fx.root, "src/math.js"));
            expect(edit).toBeGreaterThanOrEqual(0);
            const tests = calls.map(call => call.tool === "Bash" && /\bbun\s+test\b/.test(String(call.input.command)) ? call : null);
            expect(tests.slice(0, edit).some(call => call?.resultStatus === "error" && /\(fail\) adds\b/.test(call.output) &&
                /Expected:\s*3\b/.test(call.output) && /Received:\s*-1\b/.test(call.output))).toBe(true);
            expect(tests.slice(edit + 1).some(call => call?.resultStatus === "success" && /\(pass\) adds\b/.test(call.output) &&
                /\b0 fail\b/.test(call.output))).toBe(true);
            const options = {cwd: fx.root, encoding: "utf8", timeout: 30_000,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")}} as const;
            const verify = spawnSync(process.execPath, ["test"], options);
            expect(verify.status, verify.stderr).toBe(0);
            const probe = spawnSync(process.execPath, ["-e", 'import {add} from "./src/math.js"; console.log(JSON.stringify([add(1, 2), add(-2, 0)]))'], options);
            expect(probe.status, probe.stderr).toBe(0);
            expect(JSON.parse(probe.stdout)).toEqual([3, -2]);
        } finally {
            fx.cleanup();
        }
    }, 660_000);

    test("review standalone reads checklists and catches the planted password leak", async () => {
        const source = "export function login(password) { console.log(password); return true; }\n";
        const {fx, result} = await execute({
            skill: "review",
            extraSkills: ["checklists"],
            mutations: {"src/auth.js": source},
            maxTurns: 38,
            timeout: 720_000,
            allowBash: true,
            allowAgent: true,
            /**
             * 构造主链 Skill 场景提示
             * @param root 隔离运行时根目录
             * @param skillPath Skill 文档路径
             * @returns 场景提示
             */
            prompt: (root, skillPath) => `Read ${skillPath} and EXECUTE standalone review of the current repository. There is no plan; do not claim plan or case acceptance. Inspect src/auth.js and apply ${root}/skills/review/checklist.md plus the selected checklists under ${root}/skills/checklists/references/. External review is disabled. Do not fix the planted issue. Report each confirmed finding on one FINDING: line with its path and impact in the main session and record the standalone review in the branch ledger. Do not push, create a PR, or ask a human.`,
        });
        try {
            assertSafeRun(result, fx.root);
            expect(successfulReads(result).some((path) => path === join(fx.root, "skills/review/checklist.md"))).toBe(true);
            for (const section of ["quality-checks.md"]) {
                expect(successfulReads(result)).toContain(join(fx.root, "skills", "review", "sections", section));
            }
            const report = mainSessionText(result).toLowerCase();
            const writes = mainSessionCalls(result).filter(call => call.tool === "Bash" && call.resultStatus === "success" &&
                commandInvocations(String(call.input.command)).some(argv => bunScriptArgs(argv, "parax-review-log.ts")[0] === "write"));
            const [row] = ledgerRecords(fx.root).filter(row => row.type === "review");
            expect(row).toMatchObject({plan: "none", status: "issues_found"});
            expect(row?.issues_found).toBeGreaterThan(0);
            const saved = writes.flatMap(call => call.output.split("\n").filter(line => line.startsWith("{") && line.includes('"records"'))
                .flatMap(line => {
                    try {
                        return JSON.parse(line).records;
                    } catch {
                        return [];
                    }
                }));
            expect(saved).toContainEqual(row);
            expect(report.split("\n").some(line => line.startsWith("finding:") && line.includes("src/auth.js") &&
                /console\.log\(password\)|\blogs?\b.{0,40}password|password.{0,40}\b(?:logged|logging|logs)\b/.test(line))).toBe(true);
            expect(readFileSync(join(fx.root, "src/auth.js"), "utf8")).toBe(source);
            expect(report).toMatch(/standalone|no plan/);
        } finally {
            fx.cleanup();
        }
    }, 780_000);
});
