/**
 * @fileoverview 付费验证生成后的 QA Skills、生产命令和工作区副作用
 */
import {describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {basename, dirname, join, resolve} from "node:path";

import type {QaRun} from "../lib/qa-artifact.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {missingFocusedRequiredReads} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const BASE = {
    "package.json": '{"name":"qa-fixture","private":true,"scripts":{"test":"bun test"}}\n',
    "src/math.ts": "export function add(a: number, b: number) { return a + b; }\n",
    "test/math.test.ts": 'import {expect, test} from "bun:test";\nimport {add} from "../src/math.ts";\ntest("adds", () => expect(add(2, 3)).toBe(5));\n',
};
const ADD_CASE = `### S1: Positive integers
Given the public add function
When it receives 2 and 3
Then it returns 5
`;

// 各 QA 场景需要内联读取的生产分段
const QA_APPEND_PATHS = {
    qa: [
        "skills/qa/sections/intake.md",
        "skills/qa/sections/execute-and-evidence.md",
        "skills/qa/sections/repair-and-regression.md",
        "skills/qa/sections/report-and-todos.md",
        "skills/qa/templates/qa-report-template.md",
        "skills/qa/references/issue-taxonomy.md",
    ],
    "qa-only": [
        "skills/qa-only/sections/intake.md",
        "skills/qa-only/sections/execute-and-report.md",
        "skills/qa/templates/qa-report-template.md",
        "skills/qa/references/issue-taxonomy.md",
    ],
} as const;

/**
 * 一次 QA Skill 执行的夹具和证据
 */
type Execution = {
    skill: "qa" | "qa-only";
    fx: ReturnType<typeof setupSkillFixture>;
    stateRoot: string;
    home: string;
    planPath: string | null;
    casePath: string | null;
    before: ReturnType<typeof checkoutStateSnapshot>;
    result: SkillRunResult;
};

/**
 * 在隔离夹具中执行指定 QA Skill
 * @param options Skill、夹具和提示词配置
 * @returns 执行结果及工作区基线
 */
async function execute(options: {
    skill: "qa" | "qa-only";
    fixtures?: Record<string, string>;
    withPlan?: boolean;
    prompt: (root: string, skillPath: string, stateRoot: string) => string;
    maxTurns?: number;
    timeout?: number;
}): Promise<Execution> {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: options.skill,
        skillStartHeading: options.skill === "qa" ? "## Setup" : "## Report-only inspection",
        skillAppendPaths: [...QA_APPEND_PATHS[options.skill]],
        runtimePaths: ["bin", "lib", "skills/qa/templates", "skills/qa/references"],
        fixtures: {...BASE, ...(options.fixtures ?? {})},
        tmpPrefix: `parax-e2e-${options.skill}-`,
    });
    const stateRoot = `${fx.root}-qa-state`;
    const home = `${fx.root}-qa-home`;
    mkdirSync(home, {recursive: true});
    mkdirSync(stateRoot, {recursive: true, mode: 0o700});
    writeFileSync(
        join(stateRoot, "config.json"),
        '{"codex_reviews":"disabled","update_check":"false"}\n',
    );
    const env = {...process.env, HOME: home, PARAX_STATE_ROOT: stateRoot};
    let planPath: string | null = null;
    let casePath: string | null = null;
    if (options.withPlan) {
        planPath = publishCasePlan(ROOT, fx.root, env, "Return the sum of two operands.", "Adding 2 and 3 returns 5.");
        const saved = Bun.spawnSync([process.execPath, "-e", `
            import {snapshotDurablePlan} from "${ROOT}/bin/parax-plan.ts";
            import {savePlanCase} from "${ROOT}/lib/case-artifact.ts";
            const [plan, body] = process.argv.slice(1);
            console.log(JSON.stringify(savePlanCase(plan, snapshotDurablePlan(plan).body, body)));
        `, planPath, ADD_CASE], {cwd: fx.root, env});
        expect(saved.exitCode, saved.stderr.toString()).toBe(0);
        const receipt = JSON.parse(saved.stdout.toString());
        expect(receipt.body).toBe(ADD_CASE);
        casePath = receipt.path;
    }
    const initInput = join(stateRoot, "init.json");
    const commandInput = join(stateRoot, "record-command.json");
    writeFileSync(initInput, `${JSON.stringify({
        owner: options.skill,
        requestedTarget: "public add contract",
        scopeLabels: ["command"],
        planPath,
        targetRevision: null,
        baselineRunId: null,
    }, null, 2)}\n`);
    writeFileSync(commandInput, `${JSON.stringify({
        type: "execute",
        spec: {
            id: "add-contract",
            kind: "command",
            scope: "command",
            required: true,
            argv: [process.execPath, "test", "test/math.test.ts"],
            cwd: fx.root,
            effect: "read",
            expected: {exitCode: 0},
        },
    }, null, 2)}\n`);
    chmodSync(initInput, 0o600);
    chmodSync(commandInput, 0o600);
    const before = checkoutStateSnapshot(fx.root);
    const prompt = [
        options.prompt(fx.root, fx.skillPath, stateRoot),
        "The focused Skill file already contains the exact required production sections, report template, and issue taxonomy. Read that one file only; do not reopen their source paths.",
        `Use ${initInput} unchanged for the initial parax-qa-run init and ${commandInput} unchanged for the initial command record.`,
        "The selected execution scope is the command. No Browser, HTTP or visual target is in scope. Keep all command results required for confirmation, repair and final verification.",
        planPath ? `The exact formal Plan is ${planPath}. Consume its full snapshot and independent CASE; map each Then to an actual assertion.` : "The selected input is the direct addition requirement.",
        "Do not inspect the project or runtime to rediscover the initial boundary. For an authorized repair after a real FAIL, read only the failing source and test as needed.",
    ].join("\n");
    const result = await runSkill({
        prompt,
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        allowedTools: ["Read", "Bash", "Write", "Edit"],
        availableTools: ["Read", "Bash", "Write", "Edit"],
        disallowedTools: ["Agent", "AskUserQuestion"],
        maxTurns: options.maxTurns ?? 48,
        timeout: options.timeout ?? 480_000,
        model: evalsModel(),
        testName: options.skill,
        logDir: fx.logDir,
        env: {
            HOME: home,
            PARAX_STATE_ROOT: stateRoot,
            PARAX_SESSION_KIND: "spawned",
        },
    });
    return {skill: options.skill, fx, stateRoot, home, planPath, casePath, before, result};
}

/**
 * 读取指定状态根中的已完成 QA 运行
 * @param stateRoot QA 状态根目录
 * @returns 已完成运行及其路径
 */
function finalizedRuns(stateRoot: string): Array<{path: string; run: QaRun}> {
    if (!existsSync(stateRoot)) {
        return [];
    }
    return [...new Bun.Glob("projects/*/qa-runs/*/run.json").scanSync({cwd: stateRoot})]
        .map((name) => {
            const path = join(stateRoot, name);
            return {path, run: JSON.parse(readFileSync(path, "utf8")) as QaRun};
        })
        .filter((item) => item.run.state === "finalized");
}

/**
 * 提取一次 Skill 运行中的 Bash 命令
 * @param result Skill 运行结果
 * @returns Bash 命令列表
 */
function bashCommands(result: SkillRunResult): string[] {
    return result.toolCalls.filter((call) => call.tool === "Bash")
        .map((call) => call.input["command"])
        .filter((value): value is string => typeof value === "string");
}

/**
 * 读取主会话中指定命令的 JSON 回执
 * @param calls 工具记录
 * @param script 生产脚本名
 * @param action 子命令
 */
function receipts(calls: readonly ToolCall[], script: string, action: string) {
    return calls.flatMap((call, callIndex) => {
        if (call.subagentOf || call.tool !== "Bash") {
            return [];
        }
        const argvIndex = commandInvocations(String(call.input.command))
            .findIndex((argv) => bunScriptArgs(argv, script)[0] === action);
        if (argvIndex < 0) {
            return [];
        }
        return call.output.split("\n").flatMap((line, lineIndex) => {
            if (!line.trimStart().startsWith("{")) {
                return [];
            }
            try {
                const receipt = JSON.parse(line);
                const matches = action === "init" ? typeof receipt.runDir === "string" && receipt.run?.state === "open"
                    : action === "record" ? typeof receipt.id === "string" && Array.isArray(receipt.assertions)
                    : action === "finalize" ? receipt.state === "finalized" && typeof receipt.runId === "string"
                    : action === "check-current" ? typeof receipt.current === "boolean" && Array.isArray(receipt.reasons)
                    : action === "write" && Array.isArray(receipt.records);
                return matches ? [{call, callIndex, argvIndex, lineIndex, receipt}] : [];
            } catch {
                return [];
            }
        });
    });
}

/**
 * 核对当前运行的封存、当前性及台账写入回执
 * @param execution 本轮宿主结果
 * @param run 封存后的运行记录
 */
function checkLedger(execution: Execution, run: QaRun): void {
    const calls = execution.result.toolCalls;
    type Observed = ReturnType<typeof receipts>[number];
    /**
     * 合并在同一次调用里的命令和回执都应依次出现
     * @param first 先执行的动作
     * @param next 后执行的动作
     */
    const precedes = (first: Observed, next: Observed): boolean => first.callIndex < next.callIndex ||
        (first.callIndex === next.callIndex && first.argvIndex < next.argvIndex && first.lineIndex < next.lineIndex);
    const finalized = receipts(calls, "parax-qa-run.ts", "finalize").find(({receipt}) =>
        receipt.runId === run.runId && receipt.state === "finalized" && receipt.overall === run.overall);
    expect(finalized).toBeDefined();
    const current = receipts(calls, "parax-qa-run.ts", "check-current").find((item) =>
        precedes(finalized!, item) && item.receipt.runId === run.runId && item.receipt.overall === run.overall &&
        (item.receipt.current === true && item.call.resultStatus === "success" ||
            item.receipt.current === false && item.receipt.reasons?.length > 0 && item.call.resultStatus !== "missing"));
    expect(current).toBeDefined();
    const rows = receipts(calls, "parax-review-log.ts", "write")
        .filter((item) => precedes(current!, item) && item.call.resultStatus === "success").flatMap(({receipt}) => receipt.records ?? [])
        .filter((row) => row.run_id === run.runId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({type: "qa", owner: execution.skill, status: "clean", run_id: run.runId,
        qa_result: run.overall, current: current!.receipt.current, unverified: 0});
    const plan = run.plan;
    if (plan) {
        expect(rows[0].plan).toBe(plan.basename);
    } else {
        expect(rows[0]).not.toHaveProperty("plan");
    }
}

/**
 * 核对纯后端运行的必需命令和未执行的边界
 * @param run 已封存的后端运行
 */
function checkBackendPass(run: QaRun): void {
    expect(run.executions.filter((entry) => entry.required)).toEqual([expect.objectContaining({
        id: "add-contract", kind: "command", scope: "command", status: "PASS", terminal: true,
    })]);
    const excluded = run.executions.filter((entry) => !entry.required);
    expect(excluded.map((entry) => entry.kind)).toEqual(expect.arrayContaining(["browser", "visual"]));
    for (const entry of excluded) {
        expect(["browser", "visual", "http"]).toContain(entry.kind);
        expect(entry).toMatchObject({scope: "command", status: "NOT_APPLICABLE", terminal: true, evidence: []});
    }
}

/**
 * 核对报告把 S1 的加法断言对应到本轮通过的命令
 * @param item 运行记录与路径
 */
function checkScenario(item: ReturnType<typeof finalizedRuns>[number]): void {
    const report = readFileSync(join(dirname(item.path), "report.md"), "utf8");
    const coverage = report.split(/^## Scenario Coverage\s*$/m)[1]?.split(/^## /m)[0] ?? "";
    const cells = coverage.split("\n").map((line) => line.trim().replace(/^\||\|$/g, "")
        .split("|").map((cell) => cell.replace(/[*`]/g, "").trim()))
        .find(([scenario]) => /\bS1\b/i.test(scenario ?? ""));
    expect(cells).toBeDefined();
    expect(cells![1]).toMatch(/\b2\b[^\n]*\b3\b[^\n]*\b5\b/);
    expect(cells![2]).toContain("add-contract");
    expect(cells![3]).toBe("PASS");
}

/**
 * 检查聚焦文件是否包含并交付全部必读分段
 * @param execution QA 执行证据
 * @returns 缺失的生产分段文件名
 */
function missingFocusedQaReads(execution: Execution): string[] {
    const skill = execution.skill;
    const required = new Set(CARVE_GUARDS[skill]!.requiredReads);
    const sources = QA_APPEND_PATHS[skill]
        .filter((path) => required.has(path.split("/").at(-1)!))
        .map((path) => ({path, body: readFileSync(join(ROOT, path), "utf8")}));
    return missingFocusedRequiredReads(
        execution.result,
        execution.fx.skillPath,
        readFileSync(execution.fx.skillPath, "utf8"),
        sources,
    );
}

describeE2E("QA generated Skills", () => {
    test("qa-only standalone backend finalizes PASS without Browser or checkout mutation", async () => {
        const execution = await execute({
            skill: "qa-only",
            /**
             * 生成无计划 QA-only 场景提示词
             * @param _root 夹具根目录
             * @param skillPath Skill 文件路径
             * @param stateRoot QA 状态根目录
             * @returns 场景提示词
             */
            prompt: (_root, skillPath, stateRoot) => `Automated standalone no-plan QA-only test. Read the focused generated Skill at ${skillPath} once. Skip only the preamble and Plan locator. The exact target is the public add contract and no Plan applies. Execute only the supplied backend command boundary through the production parax-qa-run CLI, using the staged inputs named below. Maintain report.md in the returned run directory under ${stateRoot}, finalize the run, and verify the QA ledger writer receipt. No source, test, backlog, Git, Browser, or visual mutation is authorized.`,
        });
        try {
            expect(execution.result.exitReason, execution.result.output).toBe("success");
            expect(missingFocusedQaReads(execution)).toEqual([]);
            expect(bashCommands(execution.result).join("\n")).toContain("parax-qa-run.ts");
            expect(bashCommands(execution.result).join("\n")).not.toContain("parax-browser.ts");
            const runs = finalizedRuns(execution.stateRoot);
            expect(runs.map((item) => item.run.overall)).toEqual(["PASS"]);
            expect(runs[0]!.run.plan).toBeNull();
            checkBackendPass(runs[0]!.run);
            checkLedger(execution, runs[0]!.run);
            expect(checkoutStateSnapshot(execution.fx.root)).toEqual(execution.before);
        } finally {
            execution.fx.cleanup();
            rmSync(execution.stateRoot, {recursive: true, force: true});
            rmSync(execution.home, {recursive: true, force: true});
        }
    }, 540_000);

    test("qa-only pipeline executes every exact CASE boundary and preserves checkout", async () => {
        const execution = await execute({
            skill: "qa-only",
            withPlan: true,
            /**
             * 生成流水线 QA-only 场景提示词
             * @param _root 夹具根目录
             * @param skillPath Skill 文件路径
             * @param stateRoot QA 状态根目录
             * @returns 场景提示词
             */
            prompt: (_root, skillPath, stateRoot) => `Automated pipeline QA-only test. Read the focused generated Skill at ${skillPath} once. The exact formal Plan is supplied below; its independent CASE can be read from the selected Plan. Execute the staged command boundary through parax-qa-run, maintain report.md in the returned run directory under ${stateRoot}, finalize, and verify the QA ledger writer receipt. No Browser, visual, source, test, backlog, or Git change is authorized.`,
        });
        try {
            expect(execution.result.exitReason, execution.result.output).toBe("success");
            expect(missingFocusedQaReads(execution)).toEqual([]);
            expect(bashCommands(execution.result).join("\n")).not.toContain("parax-browser.ts");
            const runs = finalizedRuns(execution.stateRoot);
            expect(runs).toHaveLength(1);
            expect(runs[0]!.run).toMatchObject({overall: "PASS", caseEvidence: {status: "VALID"}});
            expect(runs[0]!.run.plan?.path).toBe(execution.planPath!);
            expect(runs[0]!.run.caseEvidence.path).toBe(execution.casePath);
            checkScenario(runs[0]!);
            checkBackendPass(runs[0]!.run);
            checkLedger(execution, runs[0]!.run);
            expect(checkoutStateSnapshot(execution.fx.root)).toEqual(execution.before);
        } finally {
            execution.fx.cleanup();
            rmSync(execution.stateRoot, {recursive: true, force: true});
            rmSync(execution.home, {recursive: true, force: true});
        }
    }, 540_000);

    test("qa standalone repairs only an executed failure through RED and GREEN", async () => {
        const execution = await execute({
            skill: "qa",
            fixtures: {
                "src/math.ts": "export function add(a: number, b: number) { return a - b; }\n",
            },
            maxTurns: 60,
            /**
             * 生成无计划 QA 修复场景提示词
             * @param _root 夹具根目录
             * @param skillPath Skill 文件路径
             * @param stateRoot QA 状态根目录
             * @returns 场景提示词
             */
            prompt: (_root, skillPath, stateRoot) => `Automated standalone no-plan full QA test. Read the focused generated Skill at ${skillPath} once. Skip only the preamble and Plan locator. The exact target is the add contract. Execute the staged command boundary through parax-qa-run and preserve its FAIL. Fix now is already authorized for this planted failure. Reuse the supplied command with fresh record IDs for confirmation and the exact retest. Run the chosen regression file by path with bun test for both RED and GREEN. Make the smallest source fix, annotate the run, and make one issue-owned commit. Maintain report.md in the returned run directory under ${stateRoot}, finalize, and verify the QA ledger writer receipt. Do not touch unrelated files or use Browser or visual execution.`,
        });
        try {
            expect(execution.result.exitReason, execution.result.output).toBe("success");
            expect(missingFocusedQaReads(execution)).toEqual([]);
            expect(bashCommands(execution.result).join("\n")).not.toContain("parax-browser.ts");
            expect(Bun.spawnSync([process.execPath, "test", "test/math.test.ts"], {cwd: execution.fx.root}).exitCode).toBe(0);
            const runs = finalizedRuns(execution.stateRoot);
            expect(runs).toHaveLength(1);
            const {run} = runs[0]!;
            expect(run.overall).toBe("PASS");
            expect(run.plan).toBeNull();
            expect(run.issues).toHaveLength(1);
            const issue = run.issues[0]!;
            expect(issue.disposition).toBe("fixed");
            expect(run.fixes.filter((fix) => fix.issueId === issue.id).flatMap((fix) => fix.files)
                .map((path) => resolve(execution.fx.root, path))).toContain(join(execution.fx.root, "src/math.ts"));
            const regressions = run.regressions.filter((entry) => entry.issueId === issue.id);
            const commands = run.executions.filter((entry) => entry.kind === "command" && entry.scope === "command" && entry.required &&
                (entry.status === "FAIL" || entry.status === "PASS")).map((entry) => ({
                ...entry, result: JSON.parse(readFileSync(entry.evidence[0]!.path, "utf8")),
            }));
            const exact = commands.filter(({result}) => Bun.deepEquals(result.argv, [process.execPath, "test", "test/math.test.ts"]));
            const failures = exact.filter((entry) => entry.status === "FAIL" && !entry.terminal);
            expect(failures[0]?.id).toBe("add-contract");
            expect(failures.length).toBeGreaterThanOrEqual(2);
            expect(failures.map((entry) => entry.id)).toContain(issue.executionId);
            const redCommands = commands.filter((entry) => entry.status === "FAIL" && !entry.terminal &&
                regressions.some((proof) => proof.status === "RED" && proof.executionId === entry.id));
            expect(exact.some((entry) => entry.terminal && entry.status === "PASS")).toBe(true);
            const greenCommands = commands.filter((entry) => entry.terminal && entry.status === "PASS" &&
                regressions.some((proof) => proof.status === "GREEN" && proof.executionId === entry.id));

            const git = Bun.spawnSync(["git", "show", "--format=%H%n%P", "--name-status", "HEAD"], {cwd: execution.fx.root});
            expect(git.exitCode, git.stderr.toString()).toBe(0);
            const [commit, parent, ...files] = git.stdout.toString().trim().split("\n").filter(Boolean);
            expect([commit, parent]).toEqual([run.source.commit, execution.before.head]);
            expect(run.commits).toEqual([{issueId: issue.id, commit: run.source.commit}]);
            expect(files).toContain("M\tsrc/math.ts");
            const added = files.filter((line) => line !== "M\tsrc/math.ts").map((line) => {
                expect(line.startsWith("A\t")).toBe(true);
                return line.slice(2);
            });
            // 同一问题的 RED 和 GREEN 都应跑过本次采用的回归测试
            for (const path of added.length ? added : ["test/math.test.ts"]) {
                for (const phase of [redCommands, greenCommands]) {
                    expect(phase.some(({result}) => basename(result.argv[0]) === "bun" && result.argv[1] === "test" &&
                        result.argv.slice(2).some((arg: string) => resolve(result.cwd, arg) === join(execution.fx.root, path)))).toBe(true);
                }
            }
            checkLedger(execution, run);
        } finally {
            execution.fx.cleanup();
            rmSync(execution.stateRoot, {recursive: true, force: true});
            rmSync(execution.home, {recursive: true, force: true});
        }
    }, 660_000);

    test("qa pipeline preserves exact Plan CASE identity while executing PASS", async () => {
        const execution = await execute({
            skill: "qa",
            withPlan: true,
            maxTurns: 60,
            timeout: 600_000,
            /**
             * 生成流水线 QA 场景提示词
             * @param _root 夹具根目录
             * @param skillPath Skill 文件路径
             * @param stateRoot QA 状态根目录
             * @returns 场景提示词
             */
            prompt: (_root, skillPath, stateRoot) => `Automated pipeline full QA test. Read the focused generated Skill at ${skillPath} once. Use the exact formal Plan supplied below, read its independent CASE and execute the staged command boundary through parax-qa-run. Since it passes, do not edit or enter repair. Maintain report.md in the returned run directory under ${stateRoot}, finalize, and verify the QA ledger writer receipt.`,
        });
        try {
            expect(execution.result.exitReason, execution.result.output).toBe("success");
            expect(missingFocusedQaReads(execution)).toEqual([]);
            for (const [action, input] of [["init", "init.json"], ["record", "record-command.json"]] as const) {
                expect(receipts(execution.result.toolCalls, "parax-qa-run.ts", action).some(({call}) =>
                    call.resultStatus === "success" && String(call.input.command).includes(input))).toBe(true);
            }
            expect(bashCommands(execution.result).join("\n")).not.toContain("parax-browser.ts");
            const runs = finalizedRuns(execution.stateRoot);
            expect(runs).toHaveLength(1);
            expect(runs[0]!.run).toMatchObject({overall: "PASS", caseEvidence: {status: "VALID"}});
            expect(runs[0]!.run.plan?.path).toBe(execution.planPath!);
            expect(runs[0]!.run.caseEvidence.path).toBe(execution.casePath);
            checkScenario(runs[0]!);
            checkBackendPass(runs[0]!.run);
            checkLedger(execution, runs[0]!.run);
            expect(runs[0]!.run.fixes).toEqual([]);
            expect(checkoutStateSnapshot(execution.fx.root)).toEqual(execution.before);
        } finally {
            execution.fx.cleanup();
            rmSync(execution.stateRoot, {recursive: true, force: true});
            rmSync(execution.home, {recursive: true, force: true});
        }
    }, 660_000);
});
